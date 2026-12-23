export interface Ctx {
  dt: number; time: number; tick: number;
  players: { id: string; name: string; connected: boolean }[];
  random(): number;
  randomInt(min: number, max: number): number;
  pick<T>(list: T[]): T;
  shuffle<T>(list: T[]): T[];
  id(): string;
  /** Everyone, placed where this player's screen showed them. Read-only copies. */
  seenBy(playerId: string): Record<string, any>;
  emit(name: string, data?: unknown, options?: { to?: string }): void;
  reject(reason?: string): never;
}
type InputValue = boolean | number | string;
type InputSpec = InputValue | { default: InputValue; min?: number; max?: number; maxLength?: number };
export interface BotMove { input?: Record<string, InputValue>; actions?: (string | [string, unknown?])[] }
export interface Game<S = any> {
  name?: string; maxPlayers?: number; tickRate?: number; predict?: boolean; secretRandom?: boolean; lagCompensation?: boolean;
  smooth?: string[] | false; smoothAngles?: string[]; publicKeys?: string[]; reconnectSeconds?: number;
  input?: Record<string, InputSpec>;
  setup(ctx: Ctx): S;
  join(state: S, player: { id: string; name: string }, ctx: Ctx): void;
  leave(state: S, playerId: string, ctx: Ctx): void;
  update?(state: S, inputs: Record<string, any>, ctx: Ctx): void;
  actions?: Record<string, (state: S, playerId: string, payload: any, ctx: Ctx) => void>;
  secret?: string[] | ((state: S) => string[]);
  view?(state: S, playerId: string): unknown;
  invariants?: Record<string, (state: S) => boolean | string | void>;
  bot?(state: any, me: string, ctx: Pick<Ctx, 'random' | 'randomInt' | 'pick' | 'shuffle' | 'time'>): BotMove | void;
}
export interface Net<S = any> {
  readonly state: S; readonly me: string; readonly room: string; readonly shareUrl: string; readonly connected: boolean;
  readonly players: { id: string; name: string; connected: boolean }[];
  render(): S;
  invite(): Promise<'shared' | 'copied' | 'shown' | 'cancelled'>;
  setInput(partial: Record<string, InputValue>): void;
  act(action: string, payload?: unknown): void;
  on(event: string, fn: (data: any) => void): () => void;
  leave(): void;
}
export function connect<S = any>(game: Game<S>, options?: {
  room?: string; name?: string; server?: string; lag?: number; jitter?: number; bot?: boolean; updateUrl?: boolean;
}): Promise<Net<S>>;
export function newRoomCode(): string;
export class ConnectError extends Error { code: string }
