import { ShipmentStatus } from '../types';
import type { Shipment } from '../types';

/**
 * Status considerados "efetivados" (embarque efetivamente carregado e em fluxo fiscal/financeiro/finalizado).
 */
export const EFFECTIVE_SHIPMENT_STATUSES: ShipmentStatus[] = [
  ShipmentStatus.AguardandoNota,
  ShipmentStatus.AguardandoFiscal,
  ShipmentStatus.AguardandoAdiantamento,
  ShipmentStatus.AguardandoAgendamento,
  ShipmentStatus.AguardandoDescarga,
  ShipmentStatus.ValidacaoTicket,
  ShipmentStatus.AguardandoPagamentoSaldo,
  ShipmentStatus.Finalizado,
];

const EFFECTIVE_STATUS_SET = new Set<ShipmentStatus>(EFFECTIVE_SHIPMENT_STATUSES);

export function isShipmentEffective(shipment?: Pick<Shipment, 'status'> | null): boolean {
  if (!shipment?.status) return false;
  return EFFECTIVE_STATUS_SET.has(shipment.status);
}
