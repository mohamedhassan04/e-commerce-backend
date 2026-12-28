export enum StockReceiptKind {
  TRACED = 'TRACED',
  UNTRACED = 'UNTRACED',
}

export enum StockMovementType {
  RECEIPT_TRACED = 'RECEIPT_TRACED',
  RECEIPT_UNTRACED = 'RECEIPT_UNTRACED',
  ORDER_OUT = 'ORDER_OUT',
  ORDER_CANCELLED = 'ORDER_CANCELLED',
  ADJUSTMENT_LOSS = 'ADJUSTMENT_LOSS',
  ADJUSTMENT_DAMAGE = 'ADJUSTMENT_DAMAGE',
  ADJUSTMENT_CORRECTION = 'ADJUSTMENT_CORRECTION',
  ADJUSTMENT_OTHER = 'ADJUSTMENT_OTHER',
}

export enum StockAdjustmentType {
  LOSS = 'LOSS',
  DAMAGE = 'DAMAGE',
  INVENTORY_CORRECTION = 'INVENTORY_CORRECTION',
  OTHER = 'OTHER',
}

export enum StockStatusFilter {
  ALL = 'all',
  LOW = 'low',
  OUT = 'out',
  IN = 'in',
}

/** Variants at or below this quantity are flagged as "low stock". */
export const STOCK_LOW_THRESHOLD = 10;
