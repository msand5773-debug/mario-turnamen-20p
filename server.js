
const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const path = require("path");

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({
  server,
  maxPayload: 1024
});

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 20;
const RACE_DURATION = 5 * 60 * 1000;
const FINISH_X = 790;
const PLAYER_SPEED_LIMIT = 12;

const rooms = new Map();

app.use(express.static(path.join(__dirname, "public")));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.get("/health", (req, res) => {
  res.json({
    status: "online",
    game: "Mario Turnamen 20P",
    rooms: rooms.size
  });
});

function createRoom(code) {
  return {
    code,
    players: new Map(),
    started: false,
    countdown: false,
    startTime: null,
    finishOrder: [],
    timer: null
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

function getRoomState(room) {
  return {
    type: "roomState",
    room: room.code,
    started: room.started,
    players: [...room.players.values()].map(p => ({
      id: p.id,
      name: p.name,
      x: p.x,
      y: p.y,
      lives: p.lives,
      finished: p.finished,
      eliminated: p.eliminated,
      rank: p.rank
    }))
  };
}

function broadcastState(room) {
  broadcast(room, getRoomState(room));
}

function endRace(room) {
  if (!room.started) return;

  clearTimeout(room.timer);
  room.started = false;

  const results = [...room.players.values()]
    .sort((a, b) => {
      if (a.rank && b.rank) return a.rank - b.rank;
      if (a.rank) return -1;
      if (b.rank) return 1;
      return b.x - a.x;
    })
    .map((p, index) => ({
      id: p.id,
      name: p.name,
      rank: p.rank,
      lives: p.lives,
      finished: p.finished,
      eliminated: p.eliminated,
      position: index + 1
    }));

  broadcast(room, {
    type: "raceEnded",
    results
  });

  broadcastState(room);
}

function startRace(room) {
  if (room.started || room.countdown) return;

  if (room.players.size < 1) return;

  room.countdown = true;

  let seconds = 3;

  broadcast(room, {
    type: "countdown",
    seconds
  });

  const countdownTimer = setInterval(() => {
    seconds--;

    if (seconds > 0) {
      broadcast(room, {
        type: "countdown",
        seconds
      });
    } else {
      clearInterval(countdownTimer);

      room.countdown = false;
      room.started = true;
      room.startTime = Date.now();
      room.finishOrder = [];

      for (const p of room.players.values()) {
        p.x = 80;
        p.y = 0;
        p.lives = 3;
        p.finished = false;
        p.eliminated = false;
        p.rank = null;
        p.lastMove = 0;
      }

      broadcast(room, {
        type: "gameStart",
        duration: RACE_DURATION
      });

      broadcastState(room);

      room.timer = setTimeout(() => {
        endRace(room);
      }, RACE_DURATION);
    }
  }, 1000);
}

wss.on("connection", ws => {
  ws.id = Math.random().toString(36).slice(2, 10);
  ws.roomCode = null;

  send(ws, {
    type: "connected",
    id: ws.id
  });

  ws.on("message", raw => {
    let data;

    try {
      data = JSON.parse(raw);
    } catch {
      return send(ws, {
        type: "error",
        message: "Pesan tidak valid."
      });
    }

    if (!data || typeof data.type !== "string") return;

    // BERGABUNG KE ROOM
    if (data.type === "join") {
      if (ws.roomCode) {
        return send(ws, {
          type: "error",
          message: "Kamu sudah berada di room."
        });
      }

      const name = String(data.name || "Pemain")
        .trim()
        .slice(0, 16);

      const code = String(data.room || "MARIO")
        .trim()
        .toUpperCase()
        .slice(0, 10);

      if (!/^[A-Z0-9_-]+$/.test(code)) {
        return send(ws, {
          type: "error",
          message: "Kode room tidak valid."
        });
      }

      let room = rooms.get(code);

      if (!room) {
        room = createRoom(code);
        rooms.set(code, room);
      }

      if (room.started || room.countdown) {
        return send(ws, {
          type: "error",
          message: "Pertandingan sedang berlangsung."
        });
      }

      if (room.players.size >= MAX_PLAYERS) {
        return send(ws, {
          type: "error",
          message: "Room sudah penuh. Maksimal 20 pemain."
        });
      }

      const player = {
        id: ws.id,
        name: name || "Pemain",
        ws,
        x: 80,
        y: 0,
        lives: 3,
        finished: false,
        eliminated: false,
        rank: null,
        lastMove: 0
      };

      room.players.set(ws.id, player);
      ws.roomCode = code;

      send(ws, {
        type: "joined",
        id: ws.id,
        room: code
      });

      broadcastState(room);
      return;
    }

    const room = rooms.get(ws.roomCode);
    if (!room) return;

    const player = room.players.get(ws.id);
    if (!player) return;

    // MULAI BALAPAN
    if (data.type === "start") {
      if (room.started || room.countdown) return;

      if (player.id !== [...room.players.keys()][0]) {
        return send(ws, {
          type: "error",
          message: "Hanya pembuat room yang bisa memulai."
        });
      }

      startRace(room);
      return;
    }

    // GERAKAN PEMAIN
    if (data.type === "move") {
      if (!room.started || player.finished || player.eliminated) return;

      const now = Date.now();

      if (now - player.lastMove < 35) return;

      const x = Number(data.x);
      const y = Number(data.y);

      if (!Number.isFinite(x) || !Number.isFinite(y)) return;

      if (x < player.x - 5 || x > player.x + PLAYER_SPEED_LIMIT * 3) {
        return;
      }

      if (y < -200 || y > 200) return;

      player.x = Math.max(0, Math.min(10000, x));
      player.y = Math.max(0, Math.min(200, y));
      player.lastMove = now;

      broadcast(room, {
        type: "playerMoved",
        id: player.id,
        x: player.x,
        y: player.y
      });

      return;
    }

    // TERKENA RINTANGAN
    if (data.type === "hit") {
      if (!room.started || player.finished || player.eliminated) return;

      player.lives = Math.max(0, player.lives - 1);

      broadcast(room, {
        type: "playerHit",
        id: player.id,
        lives: player.lives
      });

      if (player.lives <= 0) {
        player.eliminated = true;

        broadcast(room, {
          type: "playerEliminated",
          id: player.id,
          name: player.name
        });
      }

      broadcastState(room);

      const remaining = [...room.players.values()]
        .filter(p => !p.finished && !p.eliminated);

      if (remaining.length === 0) {
        endRace(room);
      }

      return;
    }

    // MENCAPAI GARIS FINIS
    if (data.type === "finish") {
      if (!room.started || player.finished || player.eliminated) return;

      if (player.x < FINISH_X - 30) {
        return send(ws, {
          type: "error",
          message: "Kamu belum mencapai garis finis."
        });
      }

      player.finished = true;
      player.rank = room.finishOrder.length + 1;
      room.finishOrder.push(player.id);

      broadcast(room, {
        type: "playerFinished",
        id: player.id,
        name: player.name,
        rank: player.rank
      });

      broadcastState(room);

      const remaining = [...room.players.values()]
        .filter(p => !p.finished && !p.eliminated);

      if (remaining.length === 0) {
        endRace(room);
      }

      return;
    }
  });

  ws.on("close", () => {
    const room = rooms.get(ws.roomCode);
    if (!room) return;

    room.players.delete(ws.id);

    broadcastState(room);

    if (room.players.size === 0) {
      clearTimeout(room.timer);
      rooms.delete(room.code);
      return;
    }

    if (room.started) {
      const remaining = [...room.players.values()]
        .filter(p => !p.finished && !p.eliminated);

      if (remaining.length === 0) {
        endRace(room);
      }
    }
  });

  ws.on("error", error => {
    console.error("WebSocket error:", error.message);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("================================");
  console.log(" MARIO TURNAMEN 20P ONLINE");
  console.log(" Port:", PORT);
  console.log(" Maksimal pemain:", MAX_PLAYERS);
  console.log("================================");
});
