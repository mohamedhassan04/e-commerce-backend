export interface PacketaPacketAttributes {
  number: string;
  name: string;
  surname: string;
  company?: string;
  email?: string;
  phone?: string;
  addressId: string;
  currency?: string;
  cod?: number;
  value: number;
  weight: number;
  eshop?: string;
  note?: string;
  street?: string;
  houseNumber?: string;
  city?: string;
  zip?: string;
}

export interface PacketaPacketIdDetail {
  id: string;
  barcode: string;
  barcodeText: string;
}

export interface PacketaStatusRecord {
  dateTime: string;
  statusCode: number;
  codeText: string;
  statusText: string;
  branchId: number;
  destinationBranchId: number;
  externalTrackingCode: string | null;
}

export interface PacketaCurrentStatus extends PacketaStatusRecord {
  isReturning: boolean;
  storedUntil: string | null;
  carrierId: number | null;
  carrierName: string | null;
}

export interface PacketaValidatePoint {
  isValid: boolean;
  point?: {
    name?: string;
    group?: string;
    carrierId?: string;
    country?: string;
    address?: {
      street?: string;
      city?: string;
      zip?: string;
      country?: string;
    };
  };
  errors?: Array<{ code: string; description?: string }>;
}
