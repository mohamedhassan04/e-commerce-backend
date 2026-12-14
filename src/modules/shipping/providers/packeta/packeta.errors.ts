export interface PacketaAttributeFault {
  name: string;
  fault: string;
}

export type PacketaErrorKind = 'api' | 'network' | 'timeout' | 'config';

export class PacketaError extends Error {
  constructor(
    public readonly fault: string,
    message: string,
    public readonly kind: PacketaErrorKind = 'api',
    public readonly attributeFaults: PacketaAttributeFault[] = [],
  ) {
    super(message);
    this.name = 'PacketaError';
  }

  /** Network problems and timeouts never tell us whether the packet was created. */
  get isAmbiguousForCreation(): boolean {
    return this.kind === 'network' || this.kind === 'timeout';
  }
}
