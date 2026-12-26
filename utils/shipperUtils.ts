import type { Shipment, User } from '../types';

/**
 * Verifica se o usuário é uma conta genérica placeholder de 'Embarcador'.
 */
export const isGenericShipper = (user?: User | null): boolean => {
  if (!user) return false;
  const name = (user.name || '').trim().toLowerCase();
  const email = (user.email || '').trim().toLowerCase();
  return (
    name === 'embarcador' ||
    email === 'embarcador@exemplo.com' ||
    email === 'embarcador@transcunhaoficial.com.br'
  );
};

/**
 * Resolve o solicitante/operador real responsável por um embarque,
 * priorizando usuários nominais sobre contas genéricas.
 */
export const resolveShipmentRequesterId = (shipment: Shipment, users: User[]): string => {
  const userMap = new Map<string, User>(users.map(u => [u.id, u]));

  const creatorUser = shipment.createdById ? userMap.get(shipment.createdById) : undefined;
  const embarcadorUser = shipment.embarcadorId ? userMap.get(shipment.embarcadorId) : undefined;

  if (creatorUser && !isGenericShipper(creatorUser)) {
    if (!shipment.embarcadorId || isGenericShipper(embarcadorUser)) {
      return creatorUser.id;
    }
  }

  if (embarcadorUser && !isGenericShipper(embarcadorUser)) {
    return embarcadorUser.id;
  }

  if (shipment.createdById && creatorUser && !isGenericShipper(creatorUser)) {
    return shipment.createdById;
  }

  if (shipment.statusHistory && shipment.statusHistory.length > 0) {
    for (const entry of shipment.statusHistory) {
      if (entry.userId) {
        const histUser = userMap.get(entry.userId);
        if (histUser && !isGenericShipper(histUser)) {
          return histUser.id;
        }
      }
    }
  }

  if (shipment.history && shipment.history.length > 0) {
    for (const entry of shipment.history) {
      if (entry.userId) {
        const histUser = userMap.get(entry.userId);
        if (histUser && !isGenericShipper(histUser)) {
          return histUser.id;
        }
      }
    }
  }

  if (shipment.createdById && (!embarcadorUser || isGenericShipper(embarcadorUser))) {
    return shipment.createdById;
  }

  return shipment.embarcadorId || shipment.createdById || 'UNKNOWN';
};

/**
 * Retorna os dados resolvidos do solicitante/embarcador de um embarque.
 */
export const getShipmentRequesterUser = (
  shipment: Shipment,
  users: User[]
): { id: string; name: string; profile?: string; phone?: string } => {
  const requesterId = resolveShipmentRequesterId(shipment, users);
  const user = users.find(u => u.id === requesterId);
  if (user) {
    return {
      id: user.id,
      name: user.name,
      profile: user.profile,
      phone: user.phone,
    };
  }
  return {
    id: requesterId,
    name: `Usuário (${requesterId})`,
    profile: 'Operador',
  };
};
