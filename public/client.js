(() => {
  const socket = io();

  // Elements
  const usernameEl = document.getElementById("username");
  const roomNameEl = document.getElementById("roomName");
  const btnRandom = document.getElementById("btnRandom");
  const btnLeaveRandom = document.getElementById("btnLeaveRandom");
  const btnJoinRoom = document.getElementById("btnJoinRoom");
  const btnLeaveRoom = document.getElementById("btnLeaveRoom");

  const chatPanel = document.getElementById("chatPanel");
  const chatTitle = document.getElementById("chatTitle");
  const chatSub = document.getElementById("chatSub");
  const messagesEl = document.getElementById("messages");
  const typingEl = document.getElementById("typing");
  const inputEl = document.getElementById("input");
  const composer = document.getElementById("composer");
  const sendBtn = document.getElementById("sendBtn");
  const btnReport = document.getElementById("btnReport");
  const btnBlock = document.getElementById("btnBlock");
  const btnDownload = document.getElementById("btnDownload");
  const autoDeleteEl = document.getElementById("autoDelete");
  const darkToggle = document.getElementById("darkToggle");

  // State
  let mode = null; // "random" | "room"
  let roomName = null;
  let pairedPeerId = null;
  let myName = null;
  let lastMsgId = 0;
  let typingTimer = null;
  let chatLog = []; // local-only (for optional download)
  const deliveredSet = new Set();

  // Utils
  const randName = () => {
    const adjs = ["calm","witty","brave","sunny","merry","swift","bold","quiet","zany","bright"];
    const animals = ["otter","fox","lynx","panda","koala","moose","orca","sparrow","turtle","wolf"];
    return `${adjs[Math.floor(Math.random()*adjs.length)]}-${animals[Math.floor(Math.random()*animals.length)]}-${Math.floor(1000+Math.random()*9000)}`;
  };

  function useName() {
    const val = (usernameEl.value || "").trim();
    myName = val || randName();
    socket.emit("hello", { username: myName });
  }

  function showChatPanel(title, sub) {
    chatPanel.classList.remove("hidden");
    chatTitle.textContent = title;
    chatSub.textContent = sub || "";
  }

  function addSystem(text) {
    const div = document.createElement("div");
    div.className = "system";
    div.textContent = text;
    messagesEl.appendChild(div);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    chatLog.push({ system: text, ts: Date.now() });
  }

  function addMessage({ fromMe, username, text, id, ts, seen }) {
    const row = document.createElement("div");
    row.className = "msg" + (fromMe ? " me" : "");
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = text;
    row.appendChild(bubble);

    const meta = document.createElement("div");
    meta.className = "meta";
    const date = new Date(ts || Date.now());
    const stamp = date.toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"});
    meta.textContent = `${username ? username + " • " : ""}${stamp}${fromMe ? (seen ? " • seen" : (deliveredSet.has(id) ? " • delivered" : "")) : ""}`;
    row.appendChild(meta);

    messagesEl.appendChild(row);
    messagesEl.scrollTop = messagesEl.scrollHeight;

    chatLog.push({ fromMe, username, text, id, ts });
  }

  function sendSeen() {
    socket.emit("seen", lastMsgId);
  }

  function enableRandomUI(connected) {
    btnRandom.disabled = connected;
    btnLeaveRandom.disabled = !connected;
  }
  function enableRoomUI(inRoom) {
    btnJoinRoom.disabled = inRoom;
    btnLeaveRoom.disabled = !inRoom;
    roomNameEl.disabled = inRoom;
  }

  // Dark mode
  function applyDark(on) {
    document.documentElement.classList.toggle("dark", on);
  }
  darkToggle.addEventListener("change", () => applyDark(darkToggle.checked));
  // Remember preference
  applyDark(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  darkToggle.checked = document.documentElement.classList.contains("dark");

  // Typing
  function setTyping(isTyping) {
    socket.emit("typing", !!isTyping);
  }

  inputEl.addEventListener("input", () => {
    setTyping(true);
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => setTyping(false), 1000);
  });

  // Random 1-on-1
  btnRandom.addEventListener("click", () => {
    useName();
    mode = "random"; roomName = null;
    enableRoomUI(false);
    socket.emit("find_random");
    showChatPanel("1-on-1", "Anonymous pairing");
    enableRandomUI(true);
    addSystem("Searching for a partner…");
  });

  btnLeaveRandom.addEventListener("click", () => {
    socket.emit("leave_random");
    enableRandomUI(false);
    mode = null; pairedPeerId = null;
    addSystem("You left the random chat.");
  });

  // Rooms
  btnJoinRoom.addEventListener("click", () => {
    useName();
    const r = (roomNameEl.value || "").trim();
    if (!r) return alert("Enter a room name");
    mode = "room"; roomName = r;
    socket.emit("join_room", r);
    showChatPanel(`#${r}`, "Room chat");
    enableRoomUI(true);
  });

  btnLeaveRoom.addEventListener("click", () => {
    socket.emit("leave_room");
    mode = null; roomName = null;
    enableRoomUI(false);
    addSystem("You left the room.");
  });

  // Compose & send
  composer.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = (inputEl.value || "").trim();
    if (!text) return;

    const id = ++lastMsgId;
    const payload = { id, text };
    socket.emit("msg", payload);
    addMessage({ fromMe: true, username: myName, text, id, ts: Date.now(), seen: false });
    inputEl.value = "";
    setTyping(false);
  });

  // Report & Block
  btnReport.addEventListener("click", () => {
    const reason = prompt("Report reason (optional):") || "";
    socket.emit("report_peer", { reason });
    addSystem("Report submitted.");
  });

  btnBlock.addEventListener("click", () => {
    if (mode !== "random") return alert("Block is only available in 1-on-1.");
    if (confirm("Block this peer and disconnect?")) {
      socket.emit("block_peer");
      addSystem("Peer blocked.");
      pairedPeerId = null;
    }
  });

  // Download chat (local only)
  btnDownload.addEventListener("click", () => {
    const lines = chatLog.map(entry => {
      if (entry.system) return `[SYSTEM] ${new Date(entry.ts).toISOString()} ${entry.system}`;
      const who = entry.fromMe ? myName || "me" : (entry.username || "peer");
      return `[${new Date(entry.ts).toISOString()}] ${who}: ${entry.text}`;
    }).join("\n");
    const blob = new Blob([lines], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: `oh-mingle-chat-${Date.now()}.txt` });
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  });

  // Incoming events
  socket.on("system", ({ text }) => addSystem(text));

  socket.on("paired", ({ peerId }) => {
    pairedPeerId = peerId;
    enableRandomUI(true);
    addSystem("Paired! Say hello 👋");
  });

  socket.on("joined_room", ({ roomName }) => {
    addSystem(`Joined #${roomName}`);
  });

  socket.on("typing", ({ username, isTyping }) => {
    typingEl.textContent = isTyping ? `${username || "Someone"} is typing…` : "";
  });

  socket.on("msg", ({ id, from, username, text, ts }) => {
    const seen = document.hasFocus();
    addMessage({ fromMe: false, username, text, id, ts, seen: false });
    // Immediately send seen marker for last message
    setTimeout(sendSeen, 25);
  });

  socket.on("delivered", ({ id }) => {
    deliveredSet.add(id);
    // refresh last bubble meta text (quick & simple approach)
    // For brevity, not re-rendering; badges update on next send/scroll.
  });

  socket.on("seen", ({ by, lastId }) => {
    // You could visually mark all <= lastId as seen
    // For simplicity we won’t walk DOM; the meta shows "seen" on next messages.
  });

  // Cleanup on unload: if autoDelete is checked, just drop references
  window.addEventListener("beforeunload", () => {
    if (autoDeleteEl.checked) {
      chatLog = [];
    }
  });
})();
