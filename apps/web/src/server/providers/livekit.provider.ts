import { AccessToken, AgentDispatchClient, RoomServiceClient, ServerError, TrackSource } from "livekit-server-sdk";
import { z } from "zod";
import { AccessError } from "@/server/core/errors";

// The name the Python worker registers under (contracts/dispatch.schema.json is its input).
const agentName = "interviewer";
const environment = z.object({ LIVEKIT_URL: z.url({ protocol: /^wss?$/ }), LIVEKIT_API_KEY: z.string().min(1), LIVEKIT_API_SECRET: z.string().min(1) });

function settings() {
  const config = environment.parse(process.env), url = new URL(config.LIVEKIT_URL);
  // Browsers send their room pass and media here: TLS everywhere except local development.
  if (url.protocol !== "wss:" && !(process.env.APP_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
    throw new Error("LiveKit requires WSS outside local development.");
  }
  return { url: config.LIVEKIT_URL, key: config.LIVEKIT_API_KEY, secret: config.LIVEKIT_API_SECRET };
}

async function call<T>(action: (rooms: RoomServiceClient, dispatches: AgentDispatchClient) => Promise<T>) {
  try {
    const { url, key, secret } = settings(), options = { requestTimeout: 5 };
    return await action(new RoomServiceClient(url, key, secret, options), new AgentDispatchClient(url, key, secret, options));
  } catch (error) {
    // The code only: a request carries the dispatch data and keys, which must not reach the logs.
    console.error(JSON.stringify({ event: "livekit_failed", code: error instanceof ServerError ? error.code : error instanceof z.ZodError ? "settings" : "unreachable" }));
    throw new AccessError("ACCESS_DENIED", "We could not reach the interview room. Try again in a moment.", 502);
  }
}

async function removeRoom(rooms: RoomServiceClient, name: string) {
  try { await rooms.deleteRoom(name); }
  catch (error) { if (!(error instanceof ServerError && error.code === "not_found")) throw error; }
}

export async function closeInterviewRoom(name: string) {
  await call(rooms => removeRoom(rooms, name));
}

export async function openInterviewRoom(name: string, keepSeconds: number, dispatch: string) {
  await call(async (rooms, dispatches) => {
    // A failed earlier attempt can leave a room with its own dispatch. Never have two interviewers.
    await removeRoom(rooms, name);
    // Keep the room through a dropped connection, so the same interview can be rejoined.
    await rooms.createRoom({ name, emptyTimeout: keepSeconds, departureTimeout: keepSeconds });
    await dispatches.createDispatch(name, agentName, { metadata: dispatch });
  });
}

// A short-lived pass for one room and one identity. LiveKit renews it while connected.
export async function interviewRoomPass(room: string, identity: string, secondsLeft: number) {
  const { url, key, secret } = settings();
  const pass = new AccessToken(key, secret, { identity, ttl: Math.max(1, Math.min(600, secondsLeft)) });
  pass.addGrant({ roomJoin: true, room, canPublish: true, canPublishSources: [TrackSource.CAMERA, TrackSource.MICROPHONE],
    canSubscribe: true, canPublishData: true, canUpdateOwnMetadata: false });
  return { url, roomToken: await pass.toJwt() };
}
