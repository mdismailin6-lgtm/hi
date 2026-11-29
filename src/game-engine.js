import { battleColors, countries } from "./countries.js";

export function getParticipants(gameId, participantIds) {
  const catalog = gameId === "color-battle" ? battleColors : countries;
  return participantIds.map((id) => catalog.find((participant) => participant.id === id)).filter(Boolean);
}

function settingValue(settings, name, fallback, min, max) {
  const value = Number(settings && settings[name]);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export function createFlagArena(participantIds, gameId, width = 700, height = 700, random = Math.random, settings = {}) {
  const participants = getParticipants(gameId, participantIds);
  if (participants.length < 2) throw new Error("Choose at least two participants to start a round.");

  const radius = Math.min(width, height) * 0.43;
  const ballRadius = Math.max(14, Math.min(28, radius / Math.sqrt(participants.length) * 0.43));
  const baseSpeedMultiplier = settingValue(settings, "baseSpeedMultiplier", 1.5, 0.5, 3);
  const centerX = width / 2;
  const centerY = height / 2;
  const balls = [];

  participants.forEach((participant, index) => {
    let position;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const angle = random() * Math.PI * 2;
      const distance = Math.sqrt(random()) * radius * 0.58;
      const candidate = {
        x: centerX + Math.cos(angle) * distance,
        y: centerY + Math.sin(angle) * distance
      };
      if (balls.every((ball) => Math.hypot(ball.x - candidate.x, ball.y - candidate.y) > ballRadius * 2.2)) {
        position = candidate;
        break;
      }
    }

    const angle = random() * Math.PI * 2;
    const speed = (90 + random() * 110) * baseSpeedMultiplier;
    balls.push({
      ...participant,
      x: position ? position.x : centerX + Math.cos(index) * radius * 0.25,
      y: position ? position.y : centerY + Math.sin(index) * radius * 0.25,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius: ballRadius,
      dropped: false
    });
  });

  return {
    width,
    height,
    centerX,
    centerY,
    radius,
    gapHalfAngle: settingValue(settings, "exitGapDegrees", 46, 24, 90) * Math.PI / 360,
    initialBallCount: participants.length,
    speedMultiplier: 1,
    speedBoost: settingValue(settings, "speedBoost", 1, 0, 1.5),
    ballSizeMultiplier: 1,
    ballSizeBoost: settingValue(settings, "ballSizeBoost", 0.2, 0, 0.5),
    elapsed: 0,
    balls,
    dropped: [],
    winner: null,
    finished: false
  };
}

function isInExitGap(angle, gapHalfAngle) {
  const offset = Math.atan2(Math.sin(angle - Math.PI / 2), Math.cos(angle - Math.PI / 2));
  return Math.abs(offset) <= gapHalfAngle;
}

function resolveBallCollision(first, second) {
  const dx = second.x - first.x;
  const dy = second.y - first.y;
  const distance = Math.hypot(dx, dy);
  const minimumDistance = first.radius + second.radius;
  if (!distance || distance >= minimumDistance) return;

  const nx = dx / distance;
  const ny = dy / distance;
  const overlap = minimumDistance - distance;
  first.x -= nx * overlap * 0.5;
  first.y -= ny * overlap * 0.5;
  second.x += nx * overlap * 0.5;
  second.y += ny * overlap * 0.5;

  const relativeVelocity = (second.vx - first.vx) * nx + (second.vy - first.vy) * ny;
  if (relativeVelocity >= 0) return;
  const impulse = -(1 + 1) * relativeVelocity / 2;
  first.vx -= impulse * nx;
  first.vy -= impulse * ny;
  second.vx += impulse * nx;
  second.vy += impulse * ny;
}

export function stepFlagArena(world, deltaSeconds) {
  if (world.finished) return world;
  const delta = Math.min(Math.max(deltaSeconds, 0), 1 / 30);
  world.elapsed += delta * 1000;
  let droppedThisStep = 0;

  world.balls.forEach((ball) => {
    ball.x += ball.vx * delta;
    ball.y += ball.vy * delta;

    const dx = ball.x - world.centerX;
    const dy = ball.y - world.centerY;
    const distance = Math.hypot(dx, dy) || 1;
    const nx = dx / distance;
    const ny = dy / distance;
    if (distance + ball.radius >= world.radius) {
      const angle = Math.atan2(dy, dx);
      const outwardSpeed = ball.vx * nx + ball.vy * ny;
      if (world.balls.length - droppedThisStep > 1 && isInExitGap(angle, world.gapHalfAngle) && distance >= world.radius - ball.radius && outwardSpeed > 0) {
        ball.dropped = true;
        world.dropped.unshift({ ...ball, droppedAt: world.elapsed });
        droppedThisStep += 1;
        return;
      }
      ball.x = world.centerX + nx * (world.radius - ball.radius);
      ball.y = world.centerY + ny * (world.radius - ball.radius);
      if (outwardSpeed > 0) {
        ball.vx -= 2 * outwardSpeed * nx;
        ball.vy -= 2 * outwardSpeed * ny;
      }
    }
  });

  world.balls = world.balls.filter((ball) => !ball.dropped);
  for (let first = 0; first < world.balls.length; first += 1) {
    for (let second = first + 1; second < world.balls.length; second += 1) {
      resolveBallCollision(world.balls[first], world.balls[second]);
    }
  }

  const eliminationProgress = 1 - world.balls.length / world.initialBallCount;
  const targetSpeedMultiplier = 1 + eliminationProgress * world.speedBoost;
  if (targetSpeedMultiplier > world.speedMultiplier) {
    const speedIncrease = targetSpeedMultiplier / world.speedMultiplier;
    world.balls.forEach((ball) => {
      ball.vx *= speedIncrease;
      ball.vy *= speedIncrease;
    });
    world.speedMultiplier = targetSpeedMultiplier;
  }

  const targetBallSizeMultiplier = 1 + eliminationProgress * world.ballSizeBoost;
  if (targetBallSizeMultiplier > world.ballSizeMultiplier) {
    const sizeIncrease = targetBallSizeMultiplier / world.ballSizeMultiplier;
    world.balls.forEach((ball) => {
      ball.radius *= sizeIncrease;
    });
    world.ballSizeMultiplier = targetBallSizeMultiplier;
  }

  if (world.balls.length === 1 && world.elapsed >= 5000) {
    world.winner = world.balls[0];
    world.finished = true;
  }

  return world;
}

export function drawFlagArena(canvas, world, timestamp) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const pixelRatio = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(rect.width * pixelRatio);
  const pixelHeight = Math.round(rect.height * pixelRatio);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }

  const context = canvas.getContext("2d");
  if (!context) return;
  context.setTransform(pixelRatio * rect.width / world.width, 0, 0, pixelRatio * rect.height / world.height, 0, 0);
  context.clearRect(0, 0, world.width, world.height);

  context.save();
  context.beginPath();
  context.arc(world.centerX, world.centerY, world.radius, 0, Math.PI * 2);
  context.clip();
  const background = context.createRadialGradient(world.centerX, world.centerY, world.radius * 0.05, world.centerX, world.centerY, world.radius);
  background.addColorStop(0, "#07152b");
  background.addColorStop(0.7, "#030812");
  background.addColorStop(1, "#03050a");
  context.fillStyle = background;
  context.fillRect(0, 0, world.width, world.height);
  context.restore();

  context.save();
  context.shadowColor = "#0b75ff";
  context.shadowBlur = 22;
  context.strokeStyle = "#13a9ff";
  context.lineWidth = 6;
  context.beginPath();
  context.arc(world.centerX, world.centerY, world.radius, Math.PI / 2 + world.gapHalfAngle, Math.PI / 2 - world.gapHalfAngle + Math.PI * 2);
  context.stroke();
  context.restore();

  world.balls.forEach((ball) => {
    const pulse = 0.82 + Math.sin(timestamp / 250 + ball.x) * 0.12;
    context.save();
    context.shadowColor = "#19bfff";
    context.shadowBlur = 8;
    context.beginPath();
    context.arc(ball.x, ball.y, ball.radius * pulse, 0, Math.PI * 2);
    context.fillStyle = "#101522";
    context.fill();
    context.restore();
  });

  world.dropped.slice(0, 10).forEach((ball) => {
    const age = world.elapsed - ball.droppedAt;
    if (age < 0 || age > 1100) return;
    const progress = age / 1100;
    const x = ball.x + ball.vx * progress * 0.22;
    const y = ball.y + ball.vy * progress * 0.22 + progress * 90;
    context.save();
    context.globalAlpha = 1 - progress;
    context.shadowColor = "#ff2c72";
    context.shadowBlur = 18 * (1 - progress);
    context.fillStyle = "#ff3b82";
    context.fillRect(x - 2, y - ball.radius * 2, 4, ball.radius * 1.4);
    context.beginPath();
    context.arc(x, y, ball.radius * (1 - progress * 0.25), 0, Math.PI * 2);
    context.fillStyle = "#111";
    context.fill();
    context.lineWidth = 2;
    context.strokeStyle = "#fff";
    context.stroke();
    context.restore();
  });
}
