const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
app.get('/frontend', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
  },
});

const games = {};

io.on('connection', (socket) => {
  socket.on('create-room', ({ userName, maxPlayers }) => {
    if (maxPlayers !== 2 && maxPlayers !== 3 && maxPlayers !== 4) {
      socket.emit('invalid-max-players', 'Max players can only be 2, 3 or 4');
      return;
    }

    const roomId = Math.random().toString(36).slice(2, 8);

    games[roomId] = {
      players: [],
      deck: [],
      currentTurn: 0,
      meld: [],
      hand: 1,
      started: false,
      maxPlayers,
      pile: [],
    };

    games[roomId].players.push({
      socketId: socket.id,
      userName,
      cards: [],
      status: 'waiting',
      isHost: true,
      score: 0,
      hasDrawn: false,
      drawnCard: null,
      drewFromDiscard: false,
    });

    socket.join(roomId);
    socket.roomId = roomId;

    socket.emit('room-created', roomId);
    io.to(roomId).emit('players-updated', games[roomId].players);
  });

  socket.on('join-room', ({ roomId, userName }) => {
    if (!roomId) {
      return;
    }

    const game = games[roomId];
    if (!game) {
      return;
    }

    if (game.started) {
      return;
    }

    if (game.players.length >= game.maxPlayers) {
      return;
    }

    const playerAlreadyJoined = game.players.find(
      (p) => p.socketId === socket.id
    );
    if (playerAlreadyJoined) {
      return;
    }

    games[roomId].players.push({
      socketId: socket.id,
      userName,
      cards: [],
      status: 'waiting',
      isHost: false,
      score: 0,
      hasDrawn: false,
      drawnCard: null,
      drewFromDiscard: false,
    });

    socket.join(roomId);
    socket.roomId = roomId;

    io.to(roomId).emit('room-joined', game.players);
  });

  socket.on('start-game', () => {
    const roomId = socket.roomId;
    if (!roomId) {
      return;
    }

    const game = games[roomId];
    if (!game) {
      return;
    }

    const player = game.players.find((p) => p.socketId === socket.id);
    if (!player) {
      return;
    }

    if (player.isHost === false) {
      return;
    }

    if (game.started) {
      socket.emit('game-already-started');
      return;
    }

    if (game.players.length !== game.maxPlayers) {
      return;
    }

    const deck = createDeck();
    const shuffledDeck = shuffleDeck(deck);

    game.pile = [];
    game.meld = [];

    game.deck = shuffledDeck;

    let cardsPerPlayer = 0;
    if (game.players.length === 2) {
      cardsPerPlayer = 10;
    } else {
      cardsPerPlayer = 7;
    }

    game.players.forEach((player) => {
      player.cards = [];
      player.hasDrawn = false;
      player.drawnCard = null;
      player.drewFromDiscard = false;
      for (let i = 0; i < cardsPerPlayer; i++) {
        const card = game.deck.pop();
        player.cards.push(card);
      }
      io.to(player.socketId).emit('your-cards', player.cards);
    });

    const pileCard = game.deck.pop();
    game.pile.push(pileCard);

    game.started = true;
    game.currentTurn = 0;

    io.to(roomId).emit('game-started');

    const firstPlayer = game.players[game.currentTurn];

    io.to(firstPlayer.socketId).emit('your-turn');

    io.to(roomId).emit('turn-changed', {
      playerId: firstPlayer.socketId,
      userName: firstPlayer.userName,
    });
  });

  socket.on('draw-from-deck', () => {
    const roomId = socket.roomId;
    if (!roomId) {
      return;
    }

    const game = games[roomId];
    if (!game) {
      return;
    }

    if (!game.started) {
      return;
    }

    const playerIndex = game.players.findIndex((p) => p.socketId === socket.id);

    if (playerIndex === -1) {
      return;
    }

    if (playerIndex !== game.currentTurn) {
      socket.emit('not-your-turn');
      return;
    }
    const player = game.players[playerIndex];

    if (player.hasDrawn) {
      socket.emit('already-drawn');
      return;
    }
    if (game.deck.length === 0) {
      const rebuilt = rebuildDeck(game);

      if (!rebuilt) {
        socket.emit('cannot-draw');
        return;
      }
    }

    const card = game.deck.pop();
    if (!card) {
      socket.emit('cannot-draw');
      return;
    }
    player.cards.push(card);

    player.hasDrawn = true;

    socket.emit('card-drawn', card);

    io.to(roomId).emit('deck-updated', {
      remainingCards: game.deck.length,
    });
  });

  socket.on('draw-from-discard', () => {
    const roomId = socket.roomId;

    if (!roomId) {
      return;
    }

    const game = games[roomId];

    if (!game) {
      return;
    }

    if (!game.started) {
      socket.emit('game-not-started');
      return;
    }

    const playerIndex = game.players.findIndex((p) => p.socketId === socket.id);

    if (playerIndex === -1) {
      return;
    }

    if (playerIndex !== game.currentTurn) {
      socket.emit('not-your-turn');
      return;
    }

    const player = game.players[playerIndex];

    if (player.hasDrawn) {
      socket.emit('already-drawn');
      return;
    }

    if (game.pile.length === 0) {
      socket.emit('cannot-draw-from-discard');
      return;
    }

    const card = game.pile.pop();

    if (!card) {
      socket.emit('cannot-draw-from-discard');
      return;
    }

    player.cards.push(card);

    player.hasDrawn = true;
    player.drawnCard = card;
    player.drewFromDiscard = true;

    socket.emit('card-drawn-from-discard', card);

    io.to(roomId).emit('discard-pile-updated', {
      topCard: game.pile.length > 0 ? game.pile[game.pile.length - 1] : null,
    });
  });

  socket.on('discard-card', ({ card }) => {
    const roomId = socket.roomId;

    if (!roomId) {
      return;
    }

    const game = games[roomId];

    if (!game) {
      return;
    }

    if (!game.started) {
      socket.emit('game-not-started');
      return;
    }

    const playerIndex = game.players.findIndex((p) => p.socketId === socket.id);

    if (playerIndex === -1) {
      return;
    }

    if (playerIndex !== game.currentTurn) {
      socket.emit('not-your-turn');
      return;
    }

    const player = game.players[playerIndex];

    if (!player.hasDrawn) {
      socket.emit('must-draw-first');
      return;
    }

    if (player.drewFromDiscard && player.drawnCard === card) {
      socket.emit('cannot-discard-drawn-card');
      return;
    }

    const cardIndex = player.cards.indexOf(card);

    if (cardIndex === -1) {
      socket.emit('card-not-in-hand');
      return;
    }

    player.cards.splice(cardIndex, 1);

    game.pile.push(card);

    player.hasDrawn = false;
    player.drawnCard = null;
    player.drewFromDiscard = false;

    io.to(roomId).emit('card-discarded', {
      playerId: player.socketId,
      card,
    });

    if (player.cards.length === 0) {
      player.status = 'winner';

      io.to(roomId).emit('round-won', {
        playerId: player.socketId,
        userName: player.userName,
      });

      return;
    }

    game.currentTurn = (game.currentTurn + 1) % game.players.length;

    const nextPlayer = game.players[game.currentTurn];

    io.to(nextPlayer.socketId).emit('your-turn');

    io.to(roomId).emit('turn-changed', {
      playerId: nextPlayer.socketId,
      userName: nextPlayer.userName,
    });
  });

  socket.on('create-meld', (selectedCards) => {
    const roomId = socket.roomId;

    if (!roomId) {
      return;
    }

    const game = games[roomId];

    if (!game) {
      return;
    }

    if (!game.started) {
      socket.emit('game-not-started');
      return;
    }

    const playerIndex = game.players.findIndex((p) => p.socketId === socket.id);

    if (playerIndex === -1) {
      return;
    }

    if (playerIndex !== game.currentTurn) {
      socket.emit('not-your-turn');
      return;
    }

    const player = game.players[playerIndex];

    if (!player.hasDrawn) {
      socket.emit('must-draw-first');
      return;
    }

    if (!Array.isArray(selectedCards)) {
      socket.emit('invalid-meld');
      return;
    }

    if (selectedCards.length < 3) {
      socket.emit('invalid-meld', 'Meld must contain at least 3 cards');
      return;
    }

    // Check duplicate cards in selection
    const uniqueCards = new Set(selectedCards);

    if (uniqueCards.size !== selectedCards.length) {
      socket.emit('invalid-meld', 'Duplicate cards are not allowed');
      return;
    }

    // Check that every selected card exists in player's hand
    for (const card of selectedCards) {
      if (!player.cards.includes(card)) {
        socket.emit('card-not-in-hand', card);
        return;
      }
    }

    // Check whether cards form a valid set OR run
    const isValidSet = checkSet(selectedCards);
    const isValidRun = checkRun(selectedCards);

    if (!isValidSet && !isValidRun) {
      socket.emit('invalid-meld', 'Cards do not form a valid meld');
      return;
    }

    // Remove cards from player's hand
    selectedCards.forEach((card) => {
      const index = player.cards.indexOf(card);

      if (index !== -1) {
        player.cards.splice(index, 1);
      }
    });

    game.meld.push({
      playerId: player.socketId,
      cards: selectedCards,
      type: isValidSet ? 'set' : 'run',
    });

    socket.emit('meld-created', {
      cards: selectedCards,
      type: isValidSet ? 'set' : 'run',
    });

    io.to(roomId).emit('meld-updated', game.meld);
  });

  socket.on('add-to-meld', ({ meldIndex, card }) => {
    const roomId = socket.roomId;

    if (!roomId) {
      return;
    }

    const game = games[roomId];

    if (!game) {
      return;
    }

    if (!game.started) {
      socket.emit('game-not-started');
      return;
    }

    const playerIndex = game.players.findIndex((p) => p.socketId === socket.id);

    if (playerIndex === -1) {
      return;
    }

    if (playerIndex !== game.currentTurn) {
      socket.emit('not-your-turn');
      return;
    }

    const player = game.players[playerIndex];

    if (!player.hasDrawn) {
      socket.emit('must-draw-first');
      return;
    }

    // Check meld index
    if (!Number.isInteger(meldIndex)) {
      socket.emit('invalid-meld');
      return;
    }

    const existingMeld = game.meld[meldIndex];

    if (!existingMeld) {
      socket.emit('meld-not-found');
      return;
    }

    // Check card exists in player's hand
    const cardIndex = player.cards.indexOf(card);

    if (cardIndex === -1) {
      socket.emit('card-not-in-hand', card);
      return;
    }

    // Create a temporary meld with the new card
    const newCards = [...existingMeld.cards, card];

    let isValid = false;

    if (existingMeld.type === 'set') {
      isValid = checkSet(newCards);
    } else if (existingMeld.type === 'run') {
      isValid = checkRun(newCards);
    } else {
      socket.emit('invalid-meld');
      return;
    }

    // New card makes the meld invalid
    if (!isValid) {
      socket.emit('invalid-meld', 'Card cannot be added to this meld');
      return;
    }

    // Remove card from player's hand
    player.cards.splice(cardIndex, 1);

    // Add card to existing meld
    existingMeld.cards.push(card);

    // Notify the player
    socket.emit('card-added-to-meld', {
      meldIndex,
      card,
    });

    // Notify everyone
    io.to(roomId).emit('meld-updated', game.meld);
  });

  socket.on('disconnect', () => {
    const roomId = socket.roomId;

    if (!roomId) {
      return;
    }

    const game = games[roomId];

    if (!game) {
      return;
    }

    const playerIndex = game.players.findIndex(
      (player) => player.socketId === socket.id
    );

    if (playerIndex === -1) {
      return;
    }

    const disconnectedPlayer = game.players[playerIndex];

    // Check whether the disconnected player was the current turn
    const wasCurrentTurn = playerIndex === game.currentTurn;

    // Remove player from game
    game.players.splice(playerIndex, 1);

    // If no players are left, delete the room
    if (game.players.length === 0) {
      delete games[roomId];
      return;
    }

    // If disconnected player was the host,
    // give host status to the first remaining player
    if (disconnectedPlayer.isHost) {
      game.players[0].isHost = true;
    }

    /*
      Fix currentTurn after removing a player.
  
      Example:
  
      players:
      [A, B, C]
      currentTurn = 1  -> B
  
      B disconnects
  
      players:
      [A, C]
  
      currentTurn should become 1 -> C
    */

    if (playerIndex < game.currentTurn) {
      game.currentTurn--;
    } else if (playerIndex === game.currentTurn) {
      // If removed player was at the current turn
      // keep the same index if possible.
      // If it was the last player, wrap to 0.
      if (game.currentTurn >= game.players.length) {
        game.currentTurn = 0;
      }
    }

    // Notify everyone that a player left
    io.to(roomId).emit('player-disconnected', {
      playerId: disconnectedPlayer.socketId,
      userName: disconnectedPlayer.userName,
      players: game.players,
    });

    // Update players list
    io.to(roomId).emit('players-updated', game.players);

    // If game was running
    if (game.started) {
      // Only one player remains
      if (game.players.length === 1) {
        game.players[0].status = 'winner';

        io.to(roomId).emit('game-ended', {
          reason: 'not-enough-players',
          winner: {
            playerId: game.players[0].socketId,
            userName: game.players[0].userName,
          },
        });

        return;
      }

      // If disconnected player was the current player,
      // tell the new current player that it is their turn.
      if (wasCurrentTurn) {
        const nextPlayer = game.players[game.currentTurn];

        io.to(nextPlayer.socketId).emit('your-turn');
        io.to(roomId).emit('turn-changed', {
          playerId: nextPlayer.socketId,
          userName: nextPlayer.userName,
        });
      }
    }
  });
});

function checkSet(cards) {
  const values = cards.map((card) => getCardValue(card));
  const suits = cards.map((card) => getCardSuit(card));

  // All values must be same
  const sameValue = values.every((value) => value === values[0]);

  // Suits must be different
  const uniqueSuits = new Set(suits);

  return sameValue && uniqueSuits.size === cards.length;
}

function checkRun(cards) {
  const suits = cards.map((card) => getCardSuit(card));
  const values = cards.map((card) => getCardValue(card));

  // All cards must have same suit
  const sameSuit = suits.every((suit) => suit === suits[0]);

  if (!sameSuit) {
    return false;
  }

  const numbers = values
    .map((value) => getCardNumber(value))
    .sort((a, b) => a - b);

  for (let i = 1; i < numbers.length; i++) {
    if (numbers[i] !== numbers[i - 1] + 1) {
      return false;
    }
  }

  return true;
}

function getCardValue(card) {
  return card.slice(0, -1);
}

function getCardSuit(card) {
  return card.slice(-1);
}

function getCardNumber(value) {
  const values = {
    A: 1,
    2: 2,
    3: 3,
    4: 4,
    5: 5,
    6: 6,
    7: 7,
    8: 8,
    9: 9,
    10: 10,
    J: 11,
    Q: 12,
    K: 13,
  };

  return values[value];
}

function rebuildDeck(game) {
  if (game.pile.length <= 1) {
    return false;
  }
  const topCard = game.pile.pop();
  const newDeck = [...game.pile];

  game.pile = [topCard];

  shuffleDeck(newDeck);
  game.deck = newDeck;
  return true;
}

function createDeck() {
  const deck = [];

  const suit = ['♠', '♥', '♣', '♦'];
  const value = [
    'A',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
    '9',
    '10',
    'J',
    'Q',
    'K',
  ];

  for (let i of suit) {
    for (let j of value) {
      const card = j + i;
      deck.push(card);
    }
  }

  return deck;
}

function shuffleDeck(deck) {
  for (let i = deck.length - 1; i > 0; i--) {
    let randomIndex = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[randomIndex]] = [deck[randomIndex], deck[i]];
  }

  return deck;
}

server.listen(8080, () => {
  console.log('Server is listening on PORT 8080');
});
