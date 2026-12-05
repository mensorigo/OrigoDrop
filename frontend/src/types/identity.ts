export interface DerivedIdentity {
  secretBytes: Uint8Array;
  secretCode: string;
  roomId: string;
  psk: Uint8Array;
}
