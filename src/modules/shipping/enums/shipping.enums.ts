export enum ShippingMethod {
  PACKETA_PICKUP_POINT = 'PACKETA_PICKUP_POINT',
  PACKETA_ZBOX = 'PACKETA_ZBOX',
  PACKETA_HOME = 'PACKETA_HOME',
}

export const PICKUP_SHIPPING_METHODS: ShippingMethod[] = [
  ShippingMethod.PACKETA_PICKUP_POINT,
  ShippingMethod.PACKETA_ZBOX,
];

export const isPickupShippingMethod = (method: ShippingMethod): boolean =>
  PICKUP_SHIPPING_METHODS.includes(method);

/**
 * Online payment only. The gateway is not integrated yet, so orders are
 * recorded with `CARD` and no cash-on-delivery amount is ever sent to Packeta.
 */
export enum PaymentMethod {
  CARD = 'CARD',
}

export enum ShipmentProvider {
  PACKETA = 'PACKETA',
}

export enum ShipmentStatus {
  /** Created with the order; the packet must not be sent to Packeta yet. */
  AWAITING_CONFIRMATION = 'AWAITING_CONFIRMATION',
  /** Order confirmed by an admin, queued for createPacket. */
  PENDING = 'PENDING',
  /** A createPacket request is in flight (or was, before a crash). */
  CREATING = 'CREATING',
  /** Packet exists in Packeta, label fetched when possible. */
  CREATED = 'CREATED',
  CANCELLING = 'CANCELLING',
  CANCELLED = 'CANCELLED',
  /** Packeta rejected the attributes or the configuration is wrong. */
  FAILED = 'FAILED',
  /** createPacket timed out: the packet may or may not exist. Manual check required. */
  UNKNOWN = 'UNKNOWN',
  /** Returned to sender (tracking codes 9/10). */
  RETURNED = 'RETURNED',
  /** PACKETA_DRY_RUN was on: nothing was sent to Packeta. */
  DRY_RUN = 'DRY_RUN',
}

export const SHIPMENT_TERMINAL_STATUSES: ShipmentStatus[] = [
  ShipmentStatus.CANCELLED,
  ShipmentStatus.RETURNED,
  ShipmentStatus.FAILED,
];

export const PACKETA_DELIVERED_STATUS_CODE = 7;
export const PACKETA_RETURNING_STATUS_CODES = [9, 10, 11, 21];
