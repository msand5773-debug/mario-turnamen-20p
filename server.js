
const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const path = require("path");

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 20;
const rooms = new Map();

app.use(express.static(path.join(__dirname, "public")));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

function createRoom(code) {
  return {
    code,
    players: new Map(),
    started: false,
    createdAt: Date.now()
  };
}

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function broadcast(room, data) {
  const message = JSON.stringify(data);
  for (const player of room.players.values()) {
    if (player.ws.readyState === WebSocket.OPEN) {
      player.ws.send(message);
    }
  }
}

function roomState(room) {
  return {
    type: "roomState",
    room: room.code,
    started: room.started,
    players: [...room.players.values()].map(p => ({
      id: p.id,
      name: p.name,
      x: p.x,
      y: p.y,
      finished: p.finished,
      rank: p.rank
    }))
  };
}

wss.on("connection", ws => {
  ws.id = Math.random().toString(36).slice(2, 10);
  ws.roomCode = null;

  send(ws, { type: "connected", id: ws.id });

  ws.on("message", raw => {
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return send(ws, { type: "error", message: "Pesan tidak valid." });
    }

    if (data.type === "join") {
      const name = String(data.name || "Pemain")
        .trim()
        .slice(0, 16);

      const code = String(data.room || "MARIO")
        .trim()
        .toUpperCase()
        .slice(0, 10);

      let room = rooms.get(code);
      if (!room) {
        room = createRoom(code);
        rooms.set(code, room);
      }

      if (room.started) {
        return send(ws, { type: "error", message: "Pertandingan sudah dimulai." });
      }

      if (room.players.size >= MAX_PLAYERS) {
        return send(ws, { type: "error", message: "Room sudah penuh." });
      }

      room.players.set(ws.id, {lives: 3,
        id: ws.id,
        name: name || "Pemain",
        ws,
        x: 80,
        y: 0,
        finished: false,
        rank: null
      });

      ws.roomCode = code;

      send(ws, {
        type: "joined",
        id: ws.id,
        room: code
      });

      broadcast(room, roomState(room));
    }

    if (data.type === "start") {
      const room = rooms.get(ws.roomCode);
      if (!room) return;

      room.started = true;
      broadcast(room, { type: "countdown", seconds: 3 });

      setTimeout(() => {
        if (!rooms.has(room.code)) return;
        broadcast(room, { type: "gameStart" });
      }, 3000);
    }


if (data.type === "move") {
  const room = rooms.get(ws.roomCode);
  const player = room?.players.get(ws.id);

  if (!player || !room.started || player.finished) return;

  const x = Number(data.x);
  const y = Number(data.y);

  if (!Number.isFinite(x) || !Number.isFinite(y)) return;

  player.x = Math.max(0, Math.min(10000, x));
  player.y = Math.max(0, Math.min(2000, y));

  broadcast(room, {
    type: "playerMoved",
    id: ws.id,
    x: player.x,
    y: player.y
  });
}
      const room = rooms.get(ws.roomCode);
      const player = room?.players.get(ws.id);
      if (!player || !room.started || player.finished) return;

      player.x = Math.max(0, Math.min(10000, Number(data.x) || 0));
      player.y = Math.max(-2000, Math.min(2000, Number(data.y) || 0));

      broadcast(room, {
        type: "playerMoved",
        id: ws.id,
        x: player.x,
        y: player.y
      });
    }

    if (data.type === "finish") {
      const room = rooms.get(ws.roomCode);
      const player = room?.players.get(ws.id);
      if (!player || !room.started || player.finished) return;

      player.finished = true;
      player.rank = [...room.players.values()]
        .filter(p => p.finished).length;

      broadcast(room, {
        type: "playerFinished",
        id: player.id,
        name: player.name,
        rank: player.rank
      });
    }
  });

  ws.on("close", () => {
    const room = rooms.get(ws.roomCode);
    if (!room) return;

    room.players.delete(ws.id);
    broadcast(room, roomState(room));

    if (room.players.size === 0) {
      rooms.delete(room.code);
    }
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Mario Turnamen 20P berjalan di port ${PORT}`);
});
