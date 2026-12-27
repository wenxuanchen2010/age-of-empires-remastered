/**
 * Zero-Dependency MQTT 3.1.1 over Secure WebSocket (WSS) Client (v2.19.0)
 * Enables 100% cross-device, cross-network room discovery & multiplayer relay
 * on static HTTPS hosts (GitHub Pages) — works across PC, iPad, iPhone, Chromebook,
 * Android, Cellular 4G/5G, Wi-Fi Client Isolation, and Symmetric NAT with ZERO UDP/STUN/TURN!
 */
window.AOE_MQTT_WSS = (function () {
  const BROKERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://test.mosquitto.org:8081/mqtt',
  ];

  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function encodeVarInt(n) {
    const out = [];
    let x = n >>> 0;
    do {
      let b = x % 128;
      x = Math.floor(x / 128);
      if (x > 0) b |= 0x80;
      out.push(b);
    } while (x > 0);
    return out;
  }

  function decodeVarInt(buf, offset) {
    let mult = 1;
    let val = 0;
    let i = offset;
    for (let k = 0; k < 4; k++) {
      if (i >= buf.length) return null; // Incomplete header
      const b = buf[i++];
      val += (b & 0x7f) * mult;
      if ((b & 0x80) === 0) return { value: val, nextOffset: i };
      mult *= 128;
    }
    return { value: 0, nextOffset: i, error: true };
  }

  function encodeUtf8Field(str) {
    const bytes = enc.encode(String(str || ''));
    const out = new Uint8Array(2 + bytes.length);
    out[0] = (bytes.length >> 8) & 0xff;
    out[1] = bytes.length & 0xff;
    out.set(bytes, 2);
    return out;
  }

  function concatBytes(parts) {
    let total = 0;
    for (let i = 0; i < parts.length; i++) total += parts[i].length;
    const out = new Uint8Array(total);
    let pos = 0;
    for (let i = 0; i < parts.length; i++) {
      out.set(parts[i], pos);
      pos += parts[i].length;
    }
    return out;
  }

  function buildPacket(headerByte, bodyBytes) {
    const rl = encodeVarInt(bodyBytes.length);
    const out = new Uint8Array(1 + rl.length + bodyBytes.length);
    out[0] = headerByte;
    for (let i = 0; i < rl.length; i++) out[1 + i] = rl[i];
    out.set(bodyBytes, 1 + rl.length);
    return out;
  }

  function buildConnectPacket(opts) {
    const clientId = String(opts.clientId || `aoe_${Math.random().toString(36).slice(2, 10)}`);
    const keepAlive = Math.max(15, Math.min(120, Number(opts.keepAliveSec) || 30));
    const hasWill = Boolean(opts.willTopic);

    let flags = 0x02; // Clean session
    if (hasWill) {
      flags |= 0x04; // Will Flag (QoS 0)
      if (opts.willRetain) flags |= 0x20; // Will Retain
    }

    const vh = new Uint8Array([
      0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, // "MQTT"
      0x04, // Protocol Level 4 (3.1.1)
      flags,
      (keepAlive >> 8) & 0xff,
      keepAlive & 0xff,
    ]);

    const payloadParts = [encodeUtf8Field(clientId)];
    if (hasWill) {
      payloadParts.push(encodeUtf8Field(opts.willTopic));
      payloadParts.push(encodeUtf8Field(opts.willPayload || ''));
    }

    return buildPacket(0x10, concatBytes([vh, concatBytes(payloadParts)]));
  }

  function buildSubscribePacket(packetId, topics) {
    const parts = [new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff])];
    topics.forEach((t) => {
      parts.push(encodeUtf8Field(t));
      parts.push(new Uint8Array([0x00])); // QoS 0
    });
    return buildPacket(0x82, concatBytes(parts));
  }

  function buildUnsubscribePacket(packetId, topics) {
    const parts = [new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff])];
    topics.forEach((t) => {
      parts.push(encodeUtf8Field(t));
    });
    return buildPacket(0xa2, concatBytes(parts));
  }

  function buildPublishPacket(topic, payloadText, retain) {
    const tField = encodeUtf8Field(topic);
    const pBytes = enc.encode(String(payloadText || ''));
    const body = new Uint8Array(tField.length + pBytes.length);
    body.set(tField, 0);
    body.set(pBytes, tField.length);
    const header = retain ? 0x31 : 0x30; // QoS 0, optional RETAIN
    return buildPacket(header, body);
  }

  function createPingInterval(ms, fn) {
    let worker = null;
    let fallback = null;
    try {
      const blob = new Blob([`setInterval(() => postMessage(1), ${ms});`], { type: 'application/javascript' });
      const u = URL.createObjectURL(blob);
      worker = new Worker(u);
      URL.revokeObjectURL(u);
      worker.onmessage = () => {
        try {
          fn();
        } catch (_) {}
      };
      worker.onerror = () => {
        try {
          worker.terminate();
        } catch (_) {}
        worker = null;
        if (!fallback) fallback = setInterval(fn, ms);
      };
    } catch (_) {
      fallback = setInterval(fn, ms);
    }
    return {
      stop() {
        if (worker) {
          try {
            worker.terminate();
          } catch (_) {}
          worker = null;
        }
        if (fallback) {
          clearInterval(fallback);
          fallback = null;
        }
      },
    };
  }

  function connectOne(url, opts) {
    return new Promise((resolve, reject) => {
      let ws = null;
      let settled = false;
      let connected = false;
      let closed = false;
      let rxBuf = new Uint8Array(0);
      let nextPid = 1;
      let pingTicker = null;

      const msgHandlers = new Set();
      const closeHandlers = new Set();
      const subWaiters = new Map(); // pid -> resolve

      const timeoutMs = (opts && opts.timeoutMs) || 5500;
      const fail = (errMsg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (pingTicker) {
          pingTicker.stop();
          pingTicker = null;
        }
        if (ws) {
          try {
            ws.close();
          } catch (_) {}
        }
        reject(new Error(errMsg));
      };

      const timer = setTimeout(() => fail(`Cloud relay timeout (${url})`), timeoutMs);

      try {
        ws = new WebSocket(url, ['mqtt']);
        ws.binaryType = 'arraybuffer';
      } catch (err) {
        fail((err && err.message) || `Could not open WebSocket to ${url}`);
        return;
      }

      const sendBytes = (bytes) => {
        if (!ws || ws.readyState !== WebSocket.OPEN) return false;
        try {
          ws.send(bytes);
          return true;
        } catch (_) {
          return false;
        }
      };

      const handlePacket = (type, flags, payload) => {
        // CONNACK (2)
        if (type === 2) {
          if (payload.length >= 2 && payload[1] === 0x00) {
            if (!settled) {
              settled = true;
              connected = true;
              clearTimeout(timer);
              pingTicker = createPingInterval(18000, () => {
                if (connected && !closed && ws && ws.readyState === WebSocket.OPEN) {
                  sendBytes(new Uint8Array([0xc0, 0x00])); // PINGREQ
                }
              });
              resolve(client);
            }
          } else {
            fail(`MQTT CONNACK refused (code=${payload[1]})`);
          }
          return;
        }

        // PUBLISH (3)
        if (type === 3) {
          if (payload.length < 2) return;
          const tLen = (payload[0] << 8) | payload[1];
          if (payload.length < 2 + tLen) return;
          const topic = dec.decode(payload.subarray(2, 2 + tLen));
          const qos = (flags >> 1) & 0x03;
          let bodyStart = 2 + tLen;
          if (qos > 0) bodyStart += 2; // Skip Packet Identifier
          if (bodyStart > payload.length) return;
          const text = dec.decode(payload.subarray(bodyStart));
          const retained = Boolean(flags & 0x01);
          msgHandlers.forEach((fn) => {
            try {
              fn(topic, text, retained);
            } catch (_) {}
          });
          return;
        }

        // SUBACK (9)
        if (type === 9) {
          if (payload.length >= 2) {
            const pid = (payload[0] << 8) | payload[1];
            const fn = subWaiters.get(pid);
            if (fn) {
              subWaiters.delete(pid);
              fn();
            }
          }
          return;
        }
      };

      const drainRx = () => {
        while (rxBuf.length >= 2) {
          const header = rxBuf[0];
          const decLen = decodeVarInt(rxBuf, 1);
          if (!decLen) return; // Need more bytes
          if (decLen.error) {
            rxBuf = new Uint8Array(0);
            return;
          }
          const totalLen = decLen.nextOffset + decLen.value;
          if (rxBuf.length < totalLen) return; // Wait for rest of packet
          const payload = rxBuf.subarray(decLen.nextOffset, totalLen);
          rxBuf = rxBuf.subarray(totalLen);
          handlePacket((header >> 4) & 0x0f, header & 0x0f, payload);
        }
      };

      const client = {
        url,
        isOpen: () => connected && !closed && Boolean(ws && ws.readyState === WebSocket.OPEN),
        getBufferedAmount: () => (ws && typeof ws.bufferedAmount === 'number' ? ws.bufferedAmount : 0),
        subscribe(topics, ackTimeoutMs) {
          const list = Array.isArray(topics) ? topics : [topics];
          if (!list.length || !client.isOpen()) return Promise.resolve(false);
          const pid = nextPid;
          nextPid = nextPid >= 65000 ? 1 : nextPid + 1;
          return new Promise((res) => {
            let done = false;
            const finish = (ok) => {
              if (done) return;
              done = true;
              clearTimeout(t);
              subWaiters.delete(pid);
              res(ok);
            };
            const t = setTimeout(() => finish(true), ackTimeoutMs || 2500);
            subWaiters.set(pid, () => finish(true));
            if (!sendBytes(buildSubscribePacket(pid, list))) finish(false);
          });
        },
        unsubscribe(topics) {
          const list = Array.isArray(topics) ? topics : [topics];
          if (!list.length || !client.isOpen()) return false;
          const pid = nextPid;
          nextPid = nextPid >= 65000 ? 1 : nextPid + 1;
          return sendBytes(buildUnsubscribePacket(pid, list));
        },
        publish(topic, payloadText, retain) {
          if (!client.isOpen()) return false;
          return sendBytes(buildPublishPacket(topic, payloadText, Boolean(retain)));
        },
        onMessage(fn) {
          msgHandlers.add(fn);
          return () => msgHandlers.delete(fn);
        },
        onClose(fn) {
          closeHandlers.add(fn);
          return () => closeHandlers.delete(fn);
        },
        close(graceful) {
          if (closed) return;
          closed = true;
          connected = false;
          if (pingTicker) {
            pingTicker.stop();
            pingTicker = null;
          }
          if (graceful && ws && ws.readyState === WebSocket.OPEN) {
            sendBytes(new Uint8Array([0xe0, 0x00])); // MQTT DISCONNECT
          }
          if (ws) {
            try {
              ws.close();
            } catch (_) {}
            ws = null;
          }
        },
      };

      ws.addEventListener('open', () => {
        if (closed) return;
        sendBytes(buildConnectPacket(opts || {}));
      });

      ws.addEventListener('message', (ev) => {
        if (closed) return;
        let chunk = null;
        if (ev.data instanceof ArrayBuffer) {
          chunk = new Uint8Array(ev.data);
        } else if (typeof ev.data === 'string') {
          chunk = enc.encode(ev.data);
        }
        if (!chunk || chunk.length === 0) return;
        if (rxBuf.length === 0) {
          rxBuf = chunk;
        } else {
          const merged = new Uint8Array(rxBuf.length + chunk.length);
          merged.set(rxBuf, 0);
          merged.set(chunk, rxBuf.length);
          rxBuf = merged;
        }
        drainRx();
      });

      ws.addEventListener('error', () => {
        if (!settled) fail(`Cloud relay connection failed (${url})`);
      });

      ws.addEventListener('close', (ev) => {
        const wasConnected = connected;
        connected = false;
        closed = true;
        if (pingTicker) {
          pingTicker.stop();
          pingTicker = null;
        }
        subWaiters.forEach((fn) => fn());
        subWaiters.clear();
        if (!settled) {
          fail(`Cloud relay closed before handshake (${url})`);
          return;
        }
        if (wasConnected) {
          closeHandlers.forEach((fn) => {
            try {
              fn(ev);
            } catch (_) {}
          });
        }
      });
    });
  }

  async function connect(opts) {
    const o = opts || {};
    const list = [];
    if (o.preferredUrl && typeof o.preferredUrl === 'string') {
      list.push(o.preferredUrl);
    }
    BROKERS.forEach((u) => {
      if (!list.includes(u)) list.push(u);
    });

    let lastErr = null;
    for (let i = 0; i < list.length; i++) {
      try {
        return await connectOne(list[i], Object.assign({}, o, { timeoutMs: i === 0 ? o.timeoutMs || 5000 : 7500 }));
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Could not connect to any Cloud Multiplayer Relay.');
  }

  return {
    BROKERS: BROKERS.slice(),
    connectOne,
    connect,
  };
})();
