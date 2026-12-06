import React, { useEffect, useState } from 'react';
import type { HistoryLog, User } from '../types';
import HistoryModal from './HistoryModal';
import { registrationHistoryService, type RegistrationEntityType } from '../services/registrationHistoryService';

interface RegistrationHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  entityType: RegistrationEntityType;
  entityId: string | null;
  entityLabel?: string;
  createdAt?: string;
  users: User[];
}

export const RegistrationHistoryModal: React.FC<RegistrationHistoryModalProps> = ({
  isOpen,
  onClose,
  entityType,
  entityId,
  entityLabel,
  createdAt,
  users,
}) => {
  const [history, setHistory] = useState<HistoryLog[]>([]);

  useEffect(() => {
    if (!isOpen || !entityId) {
      setHistory([]);
      return;
    }

    const withInitialMilestone = (items: HistoryLog[]): HistoryLog[] => {
      if (!createdAt || isNaN(new Date(createdAt).getTime())) return items;
      const alreadyHasCreate = items.some(i => i.description?.toLowerCase().includes('cadastrou'));
      if (alreadyHasCreate) return items;
      return [
        ...items,
        {
          id: `initial_${entityType}_${entityId}`,
          timestamp: createdAt,
          userId: 'system',
          description: 'Cadastro inicial registrado no banco de dados.',
        },
      ];
    };

    setHistory(withInitialMilestone(registrationHistoryService.getHistory(entityType, entityId)));
    let cancelled = false;
    void registrationHistoryService.getHistoryFresh(entityType, entityId).then(fresh => {
      if (!cancelled) setHistory(withInitialMilestone(fresh));
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, entityType, entityId, createdAt]);

  return (
    <HistoryModal
      isOpen={isOpen}
      onClose={onClose}
      history={history}
      users={users}
      title={`Histórico de Ações${entityLabel ? ` - ${entityLabel}` : ''}`}
    />
  );
};
