export type FeatureStatus = 'VERIFIED' | 'UNREVIEWED' | 'SIMULATED' | 'PLANNED' | 'NOT VERIFIED';
export const STATUS_TEXT: Record<FeatureStatus, string> = {
  VERIFIED: 'Implemented and verified', UNREVIEWED: 'Implemented but not independently reviewed',
  SIMULATED: 'Simulated in demo', PLANNED: 'Planned', 'NOT VERIFIED': 'Not verified',
};

/** Single source for what the product may claim. "Verified" means covered by this repository's own tests. */
export const FEATURES: { name: string; plain: string; live: FeatureStatus; demo: FeatureStatus }[] = [
  { name: 'Temporary rooms with server-enforced expiry', plain: 'The server closes the room at its deadline and drops its state from memory.', live: 'VERIFIED', demo: 'SIMULATED' },
  { name: 'Participant limit (20 maximum)', plain: 'The server refuses the 21st person, even when many join at once.', live: 'VERIFIED', demo: 'SIMULATED' },
  { name: 'Creator approves each person', plain: 'Nobody enters, or sees anything, until the room creator accepts them.', live: 'VERIFIED', demo: 'SIMULATED' },
  { name: 'Message encryption (AES-256-GCM)', plain: 'Messages are locked on your device. The server relays data it cannot read.', live: 'UNREVIEWED', demo: 'SIMULATED' },
  { name: 'Key agreement (X25519)', plain: 'Each pair of devices derives a shared secret without sending it.', live: 'UNREVIEWED', demo: 'SIMULATED' },
  { name: 'Safety numbers', plain: 'You compare digits with a teammate by phone or in person to detect a swapped key.', live: 'UNREVIEWED', demo: 'PLANNED' },
  { name: 'Encrypted incident name', plain: 'Incident name and severity reach only people the creator accepts, not the server.', live: 'UNREVIEWED', demo: 'SIMULATED' },
  { name: 'Tamper-evident incident timeline', plain: 'Each entry is chained to the one before, so later changes can be detected by comparing fingerprints. They cannot be prevented.', live: 'UNREVIEWED', demo: 'SIMULATED' },
  { name: 'Replay protection', plain: 'Copied or out-of-date messages are rejected using sequence numbers and timestamps.', live: 'VERIFIED', demo: 'SIMULATED' },
  { name: 'Rate and size limits', plain: 'Floods, oversized messages and malformed requests are refused.', live: 'VERIFIED', demo: 'SIMULATED' },
  { name: 'HTTPS and secure WebSocket', plain: 'An installed server protects all traffic this way. A local test on one computer uses plain HTTP.', live: 'VERIFIED', demo: 'NOT VERIFIED' },
  { name: 'Team sign-in with passkeys', plain: 'Invited members sign in with a passkey that is separate from company accounts. Everyone else is shown as a guest.', live: 'VERIFIED', demo: 'SIMULATED' },
  { name: 'Company sign-in (SSO)', plain: 'Connecting to an organization\'s own login system. Deliberately separate today.', live: 'PLANNED', demo: 'PLANNED' },
  { name: 'Key rotation (forward secrecy)', plain: 'Message keys are replaced every minute and old ones erased, so stolen keys do not open earlier messages.', live: 'UNREVIEWED', demo: 'PLANNED' },
  { name: 'Post-quantum key exchange', plain: 'A research direction. QSSR is not quantum-proof.', live: 'PLANNED', demo: 'PLANNED' },
];
