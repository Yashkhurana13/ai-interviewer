import { AccessToken, AgentDispatchClient, RoomServiceClient, ServerError, TrackSource } from "livekit-server-sdk";
import { configuration } from "@/server/core/config";
import { AccessError } from "@/server/core/errors";

// The name the Python worker registers under (contracts/dispatch.schema.json is its input).
const agentName = "interviewer";
function settings() {
  const config = configuration();
  return { url: config.LIVEKIT_URL, key: config.LIVEKIT_API_KEY, secret: config.LIVEKIT_API_SECRET };
}

async function call<T>(action: (rooms: RoomServiceClient, dispatches: AgentDispatchClient) => Promise<T>) {
  try {
    const { url, key, secret } = settings(), options = { requestTimeout: 5 };
    return await action(new RoomServiceClient(url, key, secret, options), new AgentDispatchClient(url, key, secret, options));
  } catch (error) {
    // The code only: a request carries the dispatch data and keys, which must not reach the logs.
    console.error(JSON.stringify({ event: "livekit_failed", code: error instanceof ServerError ? error.code : "unreachable" }));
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

// False when the room, or its call for the interviewer, is gone: a server restart loses both.
// Throws when LiveKit cannot be reached, so an outage is never taken for a lost room.
export async function interviewRoomReady(name: string) {
  return call(async (rooms, dispatches) => (await rooms.listRooms([name])).length > 0
    && (await dispatches.listDispatch(name)).some(dispatch => dispatch.agentName === agentName));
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
