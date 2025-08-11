const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

app.use(express.static("public"));

/**
 * Simple bad-words list (expand as needed).
 * We filter on the server so nothing unfiltered is relayed.
 */
const BAD_WORDS = [
  "fuck","shit","bitch","asshole","bastard","cunt","dick","pussy",
  "faggot","nigger","slut","whore"
];

function cleanMessage(text) {
  if (!text) return "";
  let cleaned = text;
  BAD_WORDS.forEach(w => {
    const re = new RegExp(`\\b${w}\\b`, "gi");
    cleaned = cleaned.replace(re, "*".repeat(w.length));
  });
  return cleaned;
}

/**
 * In-memory state (ephemeral): no persistence by design.
 */
const waitQueue = []; // sockets waiting for random 1-on-1
const reports = [];   // ephemeral storage for admin logs (can remove if not needed)

/**
 * Helpers
 */
function partnerOf(socket) {
  const partnerId = socket.data.partnerId;
  if (!partnerId) return null;
  const s = io.sockets.sockets.get(partnerId);
  return s || null;
}

function pairSockets(a, b) {
  a.data.partnerId = b.id;
  b.data.partnerId = a.id;
  a.emit("system", { text: "You are now connected 🔗" });
  b.emit("system", { text: "You are now connected 🔗" });
  a.emit("paired", { peerId: b.id, mode: "random" });
  b.emit("paired", { peerId: a.id, mode: "random" });
}

/**
 * Socket.IO
 */
io.on("connection", (socket) => {
  // metadata
  socket.data.username = null;
  socket.data.mode = null; // "random" | "room"
  socket.data.roomName = null;
  socket.data.blockedIds = new Set(); // client can request block; we enforce here

  socket.on("hello", ({ username }) => {
    socket.data.username = (username || "anon-" + socket.id.slice(0, 5));
  });

  /** RANDOM 1-on-1 */
  socket.on("find_random", () => {
    socket.data.mode = "random";
    socket.data.roomName = null;
    // if queue has someone, pair immediately
    while (waitQueue.length > 0) {
      const other = waitQueue.shift();
      if (other.connected && other.id !== socket.id) {
        pairSockets(socket, other);
        return;
      }
    }
    // otherwise enqueue
    waitQueue.push(socket);
    socket.emit("system", { text: "Searching for a partner… ⏳" });
  });

  socket.on("leave_random", () => {
    // remove from queue if present
    const idx = waitQueue.findIndex(s => s.id === socket.id);
    if (idx !== -1) waitQueue.splice(idx, 1);

    const partner = partnerOf(socket);
    if (partner) {
      partner.emit("system", { text: "Your partner left the chat." });
      partner.data.partnerId = null;
    }
    socket.data.partnerId = null;
    socket.emit("system", { text: "You left the random chat." });
  });

  /** ROOMS */
  socket.on("join_room", (roomName) => {
    roomName = (roomName || "").trim().slice(0, 40);
    if (!roomName) return;
    socket.data.mode = "room";
    socket.data.roomName = roomName;
    // leave previous room if any
    const rooms = [...socket.rooms].filter(r => r !== socket.id);
    rooms.forEach(r => socket.leave(r));

    socket.join(roomName);
    io.to(roomName).emit("system", { text: `${socket.data.username} joined #${roomName}` });
    socket.emit("joined_room", { roomName });
  });

  socket.on("leave_room", () => {
    const roomName = socket.data.roomName;
    if (roomName) {
      socket.leave(roomName);
      io.to(roomName).emit("system", { text: `${socket.data.username} left #${roomName}` });
    }
    socket.data.roomName = null;
    socket.data.mode = null;
    socket.emit("system", { text: "You left the room." });
  });

  /** TYPING INDICATOR */
  socket.on("typing", (isTyping) => {
    if (socket.data.mode === "random") {
      const p = partnerOf(socket);
      if (p) p.emit("typing", { from: socket.id, username: socket.data.username, isTyping: !!isTyping });
    } else if (socket.data.mode === "room" && socket.data.roomName) {
      socket.to(socket.data.roomName).emit("typing", { from: socket.id, username: socket.data.username, isTyping: !!isTyping });
    }
  });

  /** MESSAGE */
  socket.on("msg", (payload) => {
    const { id, text } = payload || {};
    if (typeof text !== "string") return;

    // enforce block list on sender side? We'll filter on receive
    const cleaned = cleanMessage(text);
    const msg = {
      id,
      from: socket.id,
      username: socket.data.username,
      text: cleaned,
      ts: Date.now()
    };

    // delivered ack back to sender
    socket.emit("delivered", { id });

    if (socket.data.mode === "random") {
      const p = partnerOf(socket);
      if (!p) return;
      // If partner blocked me, just drop silently
      if (p.data.blockedIds.has(socket.id)) return;
      p.emit("msg", msg);
    } else if (socket.data.mode === "room" && socket.data.roomName) {
      // broadcast to room excluding sender
      socket.to(socket.data.roomName).emit("msg", msg);
    }
  });

  /** SEEN */
  socket.on("seen", (lastId) => {
    if (socket.data.mode === "random") {
      const p = partnerOf(socket);
      if (p) p.emit("seen", { by: socket.id, lastId });
    } else if (socket.data.mode === "room" && socket.data.roomName) {
      socket.to(socket.data.roomName).emit("seen", { by: socket.id, lastId });
    }
  });

  /** BLOCK (only relevant in random pairing) */
  socket.on("block_peer", () => {
    const p = partnerOf(socket);
    if (!p) return;
    socket.data.blockedIds.add(p.id);
    // also sever connection
    p.emit("system", { text: "You were blocked and disconnected." });
    p.data.partnerId = null;
    socket.data.partnerId = null;
    socket.emit("system", { text: "Peer blocked. You are disconnected." });
  });

  /** REPORT */
  socket.on("report_peer", ({ reason }) => {
    const p = partnerOf(socket);
    const entry = {
      at: new Date().toISOString(),
      reporter: socket.id,
      reported: p ? p.id : null,
      reason: (reason || "").slice(0, 200)
    };
    reports.push(entry);
    console.log("REPORT:", entry);
    socket.emit("system", { text: "Thanks. Your report was noted." });
  });

  /** DISCONNECT CLEANUP */
  socket.on("disconnect", () => {
    // remove from waiting queue if present
    const idx = waitQueue.findIndex(s => s.id === socket.id);
    if (idx !== -1) waitQueue.splice(idx, 1);

    // notify random partner
    const p = partnerOf(socket);
    if (p) {
      p.emit("system", { text: "Your partner disconnected." });
      p.data.partnerId = null;
    }

    // notify room (if any)
    if (socket.data.roomName) {
      io.to(socket.data.roomName).emit("system", { text: `${socket.data.username} disconnected.` });
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log("oh-mingle running on http://localhost:" + PORT);
});
