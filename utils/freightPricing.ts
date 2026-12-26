import { FreightCalculationType } from '../types';
import type { Cargo, Shipment } from '../types';

/**
 * Identifica se o embarque/carga utiliza modalidade de Frete Fechado (Valor Fixo).
 */
export function isShipmentFixedFreight(shipment: Shipment, cargo?: Cargo | null): boolean {
  const calcType =
    cargo?.freightCalculationType ??
    cargo?.freightLegs?.[0]?.freightCalculationType;
  return calcType === FreightCalculationType.Fixed;
}

/**
 * Calcula a receita total bruta da empresa para um embarque,
 * suportando Frete Fechado (valor fixo) e Frete por Tonelada / Por Tonelada + ICMS.
 */
export function getShipmentCompanyTotal(shipment: Shipment, cargo?: Cargo | null): number {
  if (isShipmentFixedFreight(shipment, cargo)) {
    const fixedFromReal = Number(shipment.realProfitData?.companyFreight) || 0;
    if (fixedFromReal > 0) return fixedFromReal;
    const cargoFixed =
      Number(cargo?.companyFreightTotalFixed) ||
      Number(cargo?.freightLegs?.[0]?.companyFreightTotalFixed) ||
      0;
    if (cargoFixed > 0) return cargoFixed;
    const compSnap = Number(shipment.companyFreightRateSnapshot) || 0;
    if (compSnap > 0) return compSnap;
    return Number(cargo?.companyFreightValuePerTon) || 0;
  }

  const tonnage = Number(shipment.loadedTonnage || shipment.shipmentTonnage) || 0;
  const snapRate = Number(shipment.companyFreightRateSnapshot) || 0;
  const rate = snapRate > 0 ? snapRate : (Number(cargo?.companyFreightValuePerTon) || 0);
  if (rate > 0 && tonnage > 0) {
    return Number((rate * tonnage).toFixed(2));
  }
  const realTotal = Number(shipment.realProfitData?.companyFreight) || 0;
  return realTotal > 0 ? realTotal : 0;
}
