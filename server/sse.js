// Real-time Server-Sent Events (SSE) broadcaster for Admin Dashboard & Student Exam Sessions

const adminClients = new Set();
const sessionClients = new Map(); // sessionId -> Set<res>

export function registerAdminSSE(res) {
  adminClients.add(res);
  res.on('close', () => {
    adminClients.delete(res);
  });
}

export function registerSessionSSE(sessionId, res) {
  if (!sessionClients.has(sessionId)) {
    sessionClients.set(sessionId, new Set());
  }
  sessionClients.get(sessionId).add(res);
  res.on('close', () => {
    const set = sessionClients.get(sessionId);
    if (set) {
      set.delete(res);
      if (set.size === 0) sessionClients.delete(sessionId);
    }
  });
}

function sendEvent(res, event, data) {
  try {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  } catch {
    // Connection closed
  }
}

export function broadcastAdmin(event, payload) {
  for (const res of adminClients) {
    sendEvent(res, event, { ...payload, timestamp: new Date().toISOString() });
  }
}

export function notifySession(sessionId, event, payload) {
  const clients = sessionClients.get(sessionId);
  if (!clients) return;
  for (const res of clients) {
    sendEvent(res, event, { ...payload, timestamp: new Date().toISOString() });
  }
}

export function broadcastAllStudents(event, payload) {
  let count = 0;
  for (const clients of sessionClients.values()) {
    for (const res of clients) {
      sendEvent(res, event, { ...payload, timestamp: new Date().toISOString() });
      count++;
    }
  }
  return count;
}

// Keep-alive heartbeat every 25s so proxies/browsers don't drop SSE connections
setInterval(() => {
  for (const res of adminClients) {
    try { res.write(': keep-alive\n\n'); } catch {}
  }
  for (const set of sessionClients.values()) {
    for (const res of set) {
      try { res.write(': keep-alive\n\n'); } catch {}
    }
  }
}, 25000).unref();
