/* eslint-disable no-bitwise */
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import zlib from "node:zlib";

const deflateRaw = promisify(zlib.deflateRaw);
const inflateRaw = promisify(zlib.inflateRaw);
const deflateTail = Buffer.from([0x00, 0x00, 0xff, 0xff]);

export default async (app) => {
  app.connection = app.addeventhandler({}, ["emit", "broadcast", "count"]);

  // Server internal events a client must never trigger
  const internalEvents = ["emit", "broadcast", "connect", "disconnect", "connection"];

  // Session and role are decided by the server, never taken from the client
  app.connection.fromClient = (query, id) => {
    if (!query || typeof query !== "object" || internalEvents.includes(query.type)) return;
    delete query.session;
    delete query.role;
    return { ...query, id };
  };

  if (!app.settings.client.domain) return;

  await app.require("./httpsfallback");

  const clients = {};
  let connectedCount = 0;

  // Message size limits, small until the connection has logged in (uploads are sent as one message)
  const maxSizeAnonymous = app.settings.maxMessageSizeAnonymous || 1024 * 1024;
  const maxSizeLoggedIn = app.settings.maxMessageSize || 512 * 1024 * 1024;
  const compressMinSize = app.settings.websocketCompressMinSize || 1024;
  const high64 = (buffer, secondByte) => (secondByte & 0x7f) === 127 && buffer.readUInt32BE(2) !== 0;

  const allowedOrigin = (req) => {
    if (!app.settings.websocketCheckOrigin) return true;
    const { origin, host } = req.headers;
    if (!origin) return true;
    if (origin === "file://") return true;
    let originHost;
    try {
      originHost = new URL(origin).host;
    } catch (e) {
      return false;
    }
    return [
      host,
      app.settings.client.domain,
      `${app.settings.client.domain}:${app.settings.port}`,
      ...(app.settings.allowedOrigins || []),
    ].includes(originHost);
  };

  // Behind a local proxy the real client is the last x-forwarded-for entry (the one the proxy added)
  const clientIp = (req, socket) => {
    const ip = (socket.remoteAddress || "").replace(/^::ffff:/, "");
    const forwarded = req.headers["x-forwarded-for"];
    if (forwarded && ["127.0.0.1", "::1"].includes(ip))
      return forwarded
        .split(",")
        .pop()
        .trim()
        .replace(/^::ffff:/, "");
    return ip;
  };

  app.connection.ip = (id) => clients[id]?.ip;

  const parseWebSocketFrames = (connectionState, onTextMessage, sendFrame) => {
    let { buffer, currentMessageFragments, currentMessageOpcode, currentMessageCompressed } = connectionState;

    while (buffer.length >= 2) {
      const firstByte = buffer.readUInt8(0);
      const fin = (firstByte & 0x80) !== 0; // FIN bit
      const compressed = (firstByte & 0x40) !== 0; // RSV1, permessage-deflate
      const opcode = firstByte & 0x0f; // Opcode (last 4 bits)

      const secondByte = buffer.readUInt8(1);
      const masked = (secondByte & 0x80) !== 0; // Mask bit
      let payloadLength = secondByte & 0x7f; // Payload length (last 7 bits)

      let headerLength = 2; // Initial header length (first two bytes)

      // Determine actual payload length
      if (payloadLength === 126) {
        if (buffer.length < 4) break; // Need more data for 16-bit length
        payloadLength = buffer.readUInt16BE(2);
        headerLength += 2;
      } else if (payloadLength === 127) {
        if (buffer.length < 10) break; // Need more data for 64-bit length
        const high = buffer.readUInt32BE(2);
        const low = buffer.readUInt32BE(6);
        if (high !== 0) {
          console.warn("Received very large payload length, potentially unsupported.");
        }
        payloadLength = low; // Assuming high bits are 0 for simplicity
        headerLength += 8;
      }

      if (masked) headerLength += 4;

      // Refuse frames bigger than allowed before buffering them
      const pendingSize = (currentMessageFragments?.length || 0) + payloadLength;
      if (high64(buffer, secondByte) || pendingSize > connectionState.maxSize) {
        sendFrame(Buffer.from([0x03, 0xf1]), 0x8, false); // Close frame with 1009 message too big
        connectionState.shouldClose = true;
        break;
      }

      // Check if we have enough data for the full header and payload
      if (buffer.length < headerLength + payloadLength) {
        break; // Not enough data yet, wait for more
      }

      // Extract masking key and payload data
      let maskingKey;
      if (masked) maskingKey = buffer.subarray(headerLength - 4, headerLength);

      const payloadData = buffer.subarray(headerLength, headerLength + payloadLength);

      // Unmask the payload data if masked (server receives masked client data)
      if (masked)
        for (let i = 0; i < payloadData.length; i++) {
          // eslint-disable-next-line operator-assignment
          payloadData[i] = payloadData[i] ^ maskingKey[i % 4];
        }

      // Process the frame based on opcode and fragmentation state
      if (opcode === 0x0) {
        // Continuation Frame
        if (!currentMessageFragments) {
          console.warn("Received continuation frame without initial frame. Protocol error.");
          sendFrame(Buffer.from([0x03, 0xea]), 0x8, false); // Close frame with 1002 protocol error
          connectionState.shouldClose = true; // Signal outer scope to close
          break;
        }
        currentMessageFragments = Buffer.concat([currentMessageFragments, payloadData]);
        if (fin) {
          // End of fragmented message
          if (currentMessageOpcode === 0x1) {
            // Text
            onTextMessage(currentMessageFragments, currentMessageCompressed);
          } else if (currentMessageOpcode === 0x2) {
            // Binary
            // onBinaryMessage(currentMessageFragments);
          }
          // Reset fragmentation state
          currentMessageFragments = null;
          currentMessageOpcode = null;
        }
      } else if (opcode === 0x1 || opcode === 0x2) {
        // Text or Binary Frame
        if (currentMessageFragments) {
          console.warn("Received new message frame while fragmentation is active. Protocol error.");
          sendFrame(Buffer.from([0x03, 0xea]), 0x8, false); // Close frame with 1002 protocol error
          connectionState.shouldClose = true;
          break;
        }

        if (fin) {
          // Non-fragmented message
          if (opcode === 0x1) {
            onTextMessage(payloadData, compressed);
          } else if (opcode === 0x2) {
            // onBinaryMessage(payloadData);
          }
        } else {
          // Start of a fragmented message
          currentMessageFragments = payloadData;
          currentMessageOpcode = opcode;
          currentMessageCompressed = compressed;
        }
      } else if (opcode === 0x8) {
        // Connection Close Frame
        // console.log("Received close frame. Sending acknowledgement.");
        // sendFrame(Buffer.alloc(0), 0x8, false); // Acknowledge close
        connectionState.shouldClose = true; // Signal outer scope to close
        break; // Stop processing further frames
      } else if (opcode === 0x9) {
        // Ping Frame
        sendFrame(payloadData, 0xa, false); // Respond with Pong
      } else if (opcode === 0xa) {
        // Pong Frame
      } else {
        // Unknown opcode (non-control)
        console.warn(`Unknown opcode: ${opcode}. Sending protocol error.`);
        sendFrame(Buffer.from([0x03, 0xea]), 0x8, false); // Close frame with 1002 protocol error
        connectionState.shouldClose = true;
        break;
      }

      // Remove processed frame data from the buffer
      buffer = buffer.subarray(headerLength + payloadLength);
    }

    // Update the connectionState object that was passed in
    connectionState.buffer = buffer;
    connectionState.currentMessageFragments = currentMessageFragments;
    connectionState.currentMessageOpcode = currentMessageOpcode;
    connectionState.currentMessageCompressed = currentMessageCompressed;

    return connectionState; // Return the updated state
  };

  const sendWebSocketFrame = (socket, payload, opcode, mask, compressed) => {
    if (mask) console.log("Masssssk!!!");
    const payloadBuffer = typeof payload === "string" ? Buffer.from(payload, "utf8") : payload;
    const payloadLength = payloadBuffer.length;

    // First byte: FIN (1) | RSV1 (compressed) | RSV2-3 (00) | Opcode (4 bits)
    const firstByte = 0x80 | (compressed ? 0x40 : 0) | opcode; // FIN is always set for non-fragmented messages

    // Second byte: Mask (1) | Payload Length (7 bits)
    let secondByte = mask ? 0x80 : 0x00;
    let header = Buffer.alloc(2);

    if (payloadLength <= 125) {
      secondByte |= payloadLength;
      header.writeUInt8(firstByte, 0);
      header.writeUInt8(secondByte, 1);
    } else if (payloadLength <= 0xffff) {
      // 16-bit length
      secondByte |= 126;
      header = Buffer.alloc(4);
      header.writeUInt8(firstByte, 0);
      header.writeUInt8(secondByte, 1);
      header.writeUInt16BE(payloadLength, 2);
    } else {
      // 64-bit length
      secondByte |= 127;
      header = Buffer.alloc(10);
      header.writeUInt8(firstByte, 0);
      header.writeUInt8(secondByte, 1);
      header.writeUInt32BE(0, 2); // Most significant 32 bits (usually 0)
      header.writeUInt32BE(payloadLength, 6); // Least significant 32 bits
    }

    let fullFrame = Buffer.concat([header]);

    if (mask) {
      // Servers typically don't mask data sent to clients.
      // This 'mask' parameter would primarily be for if you were implementing
      // a client-side websocket from scratch.
      const maskingKey = Buffer.alloc(4);
      for (let i = 0; i < 4; i++) {
        maskingKey[i] = Math.floor(Math.random() * 256); // Random mask
      }
      fullFrame = Buffer.concat([fullFrame, maskingKey]);

      const maskedPayload = Buffer.alloc(payloadLength);
      for (let i = 0; i < payloadLength; i++) {
        maskedPayload[i] = payloadBuffer[i] ^ maskingKey[i % 4];
      }
      fullFrame = Buffer.concat([fullFrame, maskedPayload]);
    } else {
      fullFrame = Buffer.concat([fullFrame, payloadBuffer]);
    }

    if (socket.readyState !== "open" || !socket.writable || socket.writableEnded || socket.destroyed) return;
    socket.write(fullFrame);
  };

  app.on("start", () => {
    app.file.on("socket", ({ id, req, socket }) => {
      if (!allowedOrigin(req)) {
        console.log("WebSocket origin refused", req.headers.origin);
        socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
        return;
      }

      const key = req.headers["sec-websocket-key"];
      const sha1 = createHash("sha1");
      sha1.update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`);
      const acceptKey = sha1.digest("base64");
      if (!socket.writable) return;

      const deflate = req.headers["sec-websocket-extensions"]?.includes("permessage-deflate");

      socket.write(
        // eslint-disable-next-line prefer-template
        "HTTP/1.1 101 Web Socket Protocol Handshake\r\n" +
          "Upgrade: WebSocket\r\n" +
          "Connection: Upgrade\r\n" +
          "Sec-WebSocket-Accept: " +
          acceptKey +
          "\r\n" +
          (deflate
            ? "Sec-WebSocket-Extensions: permessage-deflate; server_no_context_takeover; client_no_context_takeover\r\n"
            : "") +
          "\r\n",
      );

      // Compression is async, the queue keeps messages in order
      let sending = Promise.resolve();
      const send = (payload) => {
        sending = sending.then(async () => {
          const data = Buffer.from(payload, "utf8");
          const compress = deflate && data.length >= compressMinSize;
          sendWebSocketFrame(
            socket,
            compress ? (await deflateRaw(data, { finishFlush: zlib.constants.Z_SYNC_FLUSH })).subarray(0, -4) : data,
            0x1,
            false,
            compress,
          );
        });
      };
      let receiving = Promise.resolve();

      const requestId = app.uuid();

      if (app.atHost.debug) console.log("Connection open");

      connectedCount++;

      clients[requestId] = { id: requestId, ip: clientIp(req, socket), emit: (data) => send(JSON.stringify(data)) };

      const connectionState = {
        buffer: Buffer.alloc(0),
        currentMessageFragments: null, // Stores fragments of a multi-frame message
        currentMessageOpcode: null, // Stores opcode of the first fragment (text or binary)
        shouldClose: false, // Flag to signal closure from parseFrames
        maxSize: maxSizeAnonymous,
      };
      let idleTimer;
      const resetIdle = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => socket.destroy(), 120000);
      };
      resetIdle();
      socket.on("data", (wsData) => {
        resetIdle();
        if (connectionState.shouldClose) return;
        connectionState.buffer = Buffer.concat([connectionState.buffer, wsData]);

        // Call the parser with the connection's state
        parseWebSocketFrames(
          connectionState,
          async (data, compressed) => {
            const decoded = receiving.then(() =>
              compressed
                ? inflateRaw(Buffer.concat([data, deflateTail]), {
                    finishFlush: zlib.constants.Z_SYNC_FLUSH,
                    maxOutputLength: connectionState.maxSize,
                  }).catch(() => null)
                : data,
            );
            receiving = decoded;
            const inflated = await decoded;
            if (!inflated) {
              sendWebSocketFrame(socket, Buffer.from([0x03, 0xf1]), 0x8, false); // Close frame with 1009 message too big
              connectionState.shouldClose = true;
              socket.end();
              return;
            }
            const output = inflated.toString("utf8");

            // Heartbeat, answered so the client can detect a dead link
            if (output === "{}") {
              send("{}");
              return;
            }

            let message;
            try {
              message = JSON.parse(output);
            } catch (e) {
              const part = output.substring(0, 50);
              console.log(`Unparsed: ${output.length} ${part}`);
              return;
            }
            const query = app.connection.fromClient(message, requestId);
            if (!query) {
              if (message?.callbackClient)
                send(
                  JSON.stringify({
                    callbackClient: message.callbackClient,
                    type: message.type,
                    error: "Invalid event",
                  }),
                );
              return;
            }
            const result = await app.connection.event(query.type, query);
            if (["login", "logout"].includes(query.type)) {
              const { session } = await app.session.add({ id: requestId });
              connectionState.maxSize = session ? maxSizeLoggedIn : maxSizeAnonymous;
            }
            // Remove callbackid in future
            if (result.callbackClient || result.callbackid) send(JSON.stringify(result));
          },
          (payload, opcode, mask) => sendWebSocketFrame(socket, payload, opcode, mask),
        );

        // If parseWebSocketFrames signaled to close, do it here
        if (connectionState.shouldClose) socket.end();
      });

      app.connection.event("connect", { id: requestId, req });

      socket.on("abort", () => {
        app.file.event("load", { id, request: { abort: true } });
      });
      socket.on("error", (error) => {
        if (!["ECONNRESET", "EPIPE"].includes(error.code)) console.log("WebSocket error", error);
      });
      socket.on("close", () => {
        clearTimeout(idleTimer);
        connectedCount--;
        if (app.settings.debug) console.log("Client closed");
        delete clients[requestId];
        app.connection.event("disconnect", requestId);
      });
    });
  });

  app.connection.on("emit", (data) => {
    if (clients[data.id]) clients[data.id].emit(data);
    else if (data.missing !== false) return { ...data, missing: true };
  });

  app.connection.on("broadcast", (data) => {
    Object.values(clients)
      .filter((client) => client.id !== data.id)
      .forEach((client) => client.emit(data));
  });

  app.connection.on("count", (query) => {
    app.session.add(query);

    if (!["config", "super"].includes(query.session?.role)) return;
    return { ...query, connectedCount };
  });
};
