import { AccessToken, AgentDispatchClient, EgressClient, EgressStatus, EncodedFileOutput, RoomServiceClient, ServerError, TrackSource, WebhookReceiver, type EgressInfo } from "livekit-server-sdk";
import { configuration } from "@/server/core/config";
import { AccessError } from "@/server/core/errors";

// The name the Python worker registers under (contracts/dispatch.schema.json is its input).
const agentName = "interviewer";
// LiveKit marks a worker in a room with this kind (ParticipantInfo.Kind.AGENT). The SDK does not export the name.
const agentKind = 4;
function settings() {
  const config = configuration();
  return { url: config.LIVEKIT_URL, key: config.LIVEKIT_API_KEY, secret: config.LIVEKIT_API_SECRET };
}

async function call<T>(action: (rooms: RoomServiceClient, dispatches: AgentDispatchClient, egress: EgressClient) => Promise<T>) {
  try {
    const { url, key, secret } = settings(), options = { requestTimeout: 5 };
    return await action(new RoomServiceClient(url, key, secret, options), new AgentDispatchClient(url, key, secret, options),
      new EgressClient(url, key, secret, options));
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

// LiveKit accepts a call for the interviewer even when no worker is running to take it, and does not repeat
// it later. Only the interviewer's own place in the room shows that it is ready.
export async function interviewerWaiting(name: string) {
  return call(async rooms => (await rooms.listRooms([name])).length > 0
    && (await rooms.listParticipants(name)).some(participant => Number(participant.kind) === agentKind));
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

// One recording file of one candidate connection, as LiveKit Egress reports it.
export type RoomRecording = { egressId: string; state: "recording" | "ended" | "failed"; objectKey: string;
  startedAt?: Date; endedAt?: Date; sizeBytes?: bigint };
export type RoomEvent = { id: string; name: string; room?: string; identity?: string; connectionId?: string; recording?: RoomRecording };

const nanosecondsPerMillisecond = BigInt(1_000_000);
const time = (nanoseconds: bigint) => nanoseconds > 0 ? new Date(Number(nanoseconds / nanosecondsPerMillisecond)) : undefined;
function recordingFacts(info: EgressInfo): RoomRecording | undefined {
  const file = info.fileResults[0];
  const requested = info.request.case === "participant" ? info.request.value.fileOutputs[0]?.filepath : undefined;
  const objectKey = file?.filename || requested;
  if (!objectKey) return undefined;
  const finished = [EgressStatus.EGRESS_COMPLETE, EgressStatus.EGRESS_LIMIT_REACHED].includes(info.status);
  const running = [EgressStatus.EGRESS_STARTING, EgressStatus.EGRESS_ACTIVE, EgressStatus.EGRESS_ENDING].includes(info.status);
  return { egressId: info.egressId, state: running ? "recording" : finished && file ? "ended" : "failed", objectKey,
    startedAt: time(file?.startedAt ?? info.startedAt), endedAt: time(file?.endedAt ?? info.endedAt), sizeBytes: file?.size };
}

// Egress uploads to the private storage named in its own settings (ops/egress.yaml),
// so no storage key travels in a request or reaches the web logs.
export async function startCandidateRecording(room: string, identity: string, objectKey: string): Promise<RoomRecording> {
  const info = await call((_rooms, _dispatches, egress) =>
    // No manifest: it would be a second file per connection that nothing else knows to delete.
    egress.startParticipantEgress(room, identity, { file: new EncodedFileOutput({ filepath: objectKey, disableManifest: true }) }));
  return { egressId: info.egressId, state: "recording", objectKey };
}

// The id of the connection this identity has in the room right now. Undefined when it is not there.
export async function roomConnectionId(room: string, identity: string) {
  return call(async rooms => {
    try { return (await rooms.getParticipant(room, identity)).sid; }
    catch (error) { if (error instanceof ServerError && error.code === "not_found") return undefined; throw error; }
  });
}

export async function listRoomRecordings(room: string) {
  const list = await call((_rooms, _dispatches, egress) => egress.listEgress({ roomName: room }));
  return list.map(recordingFacts).filter(item => item !== undefined);
}

// Undefined for a body that LiveKit did not sign with this server's key.
export async function readRoomEvent(body: string, authorization: string | undefined): Promise<RoomEvent | undefined> {
  const { key, secret } = settings();
  try {
    const event = await new WebhookReceiver(key, secret).receive(body, authorization);
    return { id: event.id, name: event.event, room: event.room?.name || event.egressInfo?.roomName,
      identity: event.participant?.identity, connectionId: event.participant?.sid, recording: event.egressInfo && recordingFacts(event.egressInfo) };
  } catch { return undefined; }
}
