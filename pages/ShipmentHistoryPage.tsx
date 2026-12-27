
import React, { useState, useMemo, useEffect } from 'react';
import Header from '../components/Header';
import ShipmentTable from '../components/ShipmentTable';
import ShipmentHistoryFilter, { ShipmentHistoryInlineFilters } from '../components/ShipmentHistoryFilter';
import HistoryModal from '../components/HistoryModal';
import AttachmentModal from '../components/AttachmentModal';
import CargoDetailsModal from '../components/CargoDetailsModal';
import CancellationReasonChart from '../components/CancellationReasonChart';
import { AtuaCtrcHistoricalImportModal } from '../components/AtuaCtrcHistoricalImportModal';
import type { Shipment, Cargo, User, Product, Client, Vehicle, Driver, RiskQueryOption, Branch } from '../types';
import { ShipmentStatus, UserProfile } from '../types';
import { FileSpreadsheet } from 'lucide-react';
import { isCteApplicableForStatus, getShipmentCte, getShipmentEffectiveDate, isStayForShipment, findCargoById, findProductForCargo, checkRequiresRiskManagement } from '../utils';
import { StayRecord } from '../utils/toolStorage';
import { calculateShipmentExpenses } from '../utils/operationalExpensesCalculator';

interface ShipmentHistoryPageProps {
  shipments: Shipment[];
  cargos: Cargo[];
  drivers: Driver[];
  users: User[];
  currentUser: User;
  clients: Client[];
  products: Product[];
  vehicles: Vehicle[];
  onDeleteShipment: (shipmentId: string) => void;
  onRevertStatus?: (shipmentId: string) => void;
  onDeleteAttachment?: (shipmentId: string, url: string) => Promise<void>;
  onUpdatePrice?: (shipmentId: string, data: { newTotal: number, newRate?: number, newCompanyRate?: number }) => void;
  onUpdateShipmentData?: (shipmentId: string, data: Partial<Shipment>, options?: { silent?: boolean }) => void;
  onUpdateAttachment?: (shipmentId: string, data: any) => Promise<void>;
  stays?: StayRecord[];
  riskQueryOptions?: RiskQueryOption[];
  onCreateShipment?: (data: any) => Promise<void> | void;
  branches?: Branch[];
  onRefreshData?: () => Promise<void> | void;
}

const ShipmentHistoryPage: React.FC<ShipmentHistoryPageProps> = ({ shipments, cargos, drivers, users, currentUser, clients, products, vehicles, onDeleteShipment, onRevertStatus, onDeleteAttachment, onUpdatePrice, onUpdateShipmentData, onUpdateAttachment, stays = [], riskQueryOptions, onCreateShipment, branches = [], onRefreshData }) => {
  const [activeStatus, setActiveStatus] = useState<ShipmentStatus>(ShipmentStatus.Finalizado);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [isAttachmentModalOpen, setAttachmentModalOpen] = useState(false);
  const [isAtuaImportModalOpen, setIsAtuaImportModalOpen] = useState(false);
  const canImportAtuaCtrc = [
    UserProfile.Desenvolvedor,
    UserProfile.Admin,
    UserProfile.Diretor,
    UserProfile.Financeiro,
  ].includes(currentUser.profile);
  const [selectedShipment, setSelectedShipment] = useState<Shipment | null>(null);
  const [detailsModalCargo, setDetailsModalCargo] = useState<Cargo | null>(null);
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [marginOperator, setMarginOperator] = useState<'>' | '<' | ''>('');
  const [marginValue, setMarginValue] = useState<string>('');
  const [filterCte, setFilterCte] = useState('');
  const [filterNfe, setFilterNfe] = useState('');
  const [filterMdfe, setFilterMdfe] = useState('');
  const [filterId, setFilterId] = useState('');
  const [filterSolicitante, setFilterSolicitante] = useState('');

  const cargoMap = useMemo(() => new Map(cargos.map(c => [c.id, c])), [cargos]);

  const calculateMargin = (s: Shipment) => {
    const cargo = cargoMap.get(s.cargoId);
    if (!cargo) return 0;
    const expenses = calculateShipmentExpenses(s, cargo, undefined, stays);
    
    const demurrageProfit = stays
        .filter(stay => isStayForShipment(stay, s))
        .reduce((sum, stay) => sum + ((stay.approvedValue || 0) - (stay.driverPaidValue || 0)), 0);
        
    return expenses.netProfit + demurrageProfit;
  };

  // Sync selected shipment with latest data from props
  useEffect(() => {
    if (selectedShipment) {
      const updated = shipments.find(s => s.id === selectedShipment.id);
      if (updated && JSON.stringify(updated) !== JSON.stringify(selectedShipment)) {
        setSelectedShipment(updated);
      }
    }
  }, [shipments, selectedShipment]);

  const filteredShipments = useMemo(() => {
    return shipments.filter(shipment => {
        const matchesStatus = shipment.status === activeStatus;
        let matchesDate = true;
        
        const effectiveDate = getShipmentEffectiveDate(shipment) || shipment.scheduledDate;
        if (startDate) {
            matchesDate = matchesDate && effectiveDate >= startDate;
        }
        if (endDate) {
            matchesDate = matchesDate && effectiveDate <= endDate;
        }

        let matchesMargin = true;
        if (marginOperator && marginValue !== '') {
            const margin = calculateMargin(shipment);
            const val = parseFloat(marginValue);
            if (marginOperator === '>') matchesMargin = margin > val;
            else if (marginOperator === '<') matchesMargin = margin < val;
        }

        let matchesId = true;
        if (filterId.trim()) {
          const q = filterId.trim().toLowerCase();
          const idMatch = shipment.id.toLowerCase().includes(q);
          const cargo = cargoMap.get(shipment.cargoId);
          const cargoSeqMatch = cargo?.sequenceId ? String(cargo.sequenceId).toLowerCase().includes(q) : false;
          matchesId = idMatch || cargoSeqMatch;
        }

        let matchesSolicitante = true;
        if (filterSolicitante.trim()) {
          const embarcadorUser = users.find(u => u.id === shipment.embarcadorId);
          const embarcadorName = embarcadorUser?.name || '';
          matchesSolicitante = shipment.embarcadorId === filterSolicitante || embarcadorName.toLowerCase().includes(filterSolicitante.trim().toLowerCase());
        }

        let matchesCte = true;
        if (filterCte.trim()) {
          const cteVal = getShipmentCte(shipment);
          matchesCte = isCteApplicableForStatus(shipment.status) && (
            (cteVal !== '-' && cteVal.toLowerCase().includes(filterCte.trim().toLowerCase())) ||
            !!(shipment.cteNumber?.toLowerCase().includes(filterCte.trim().toLowerCase()))
          );
        }
        let matchesNfe = true;
        if (filterNfe.trim()) matchesNfe = !!(shipment.nfeNumber?.toLowerCase().includes(filterNfe.trim().toLowerCase()));
        let matchesMdfe = true;
        if (filterMdfe.trim()) matchesMdfe = !!(shipment.mdfeNumber?.toLowerCase().includes(filterMdfe.trim().toLowerCase()));
        
        return matchesStatus && matchesDate && matchesMargin && matchesId && matchesSolicitante && matchesCte && matchesNfe && matchesMdfe;
    });
  }, [shipments, activeStatus, startDate, endDate, marginOperator, marginValue, cargoMap, filterId, filterSolicitante, filterCte, filterNfe, filterMdfe, users]);

  const cancellationReasonData = useMemo(() => {
    const cancelledShipments = shipments.filter(s => s.status === ShipmentStatus.Cancelado);
    const counts: Record<string, number> = {};
    
    cancelledShipments.forEach(s => {
      const reason = s.cancellationReason || 'Não informado';
      counts[reason] = (counts[reason] || 0) + 1;
    });

    const colors = [
      'bg-red-500', 
      'bg-orange-500', 
      'bg-yellow-500', 
      'bg-blue-500', 
      'bg-emerald-500', 
      'bg-purple-500',
      'bg-pink-500',
      'bg-indigo-500'
    ];

    const sorted = Object.entries(counts)
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);

    // Limit to top 5 and group others
    if (sorted.length > 5) {
      const top5 = sorted.slice(0, 5);
      const othersValue = sorted.slice(5).reduce((sum, item) => sum + item.value, 0);
      top5.push({ label: 'Outros', value: othersValue });
      return top5.map((item, i) => ({ ...item, color: colors[i % colors.length] }));
    }

    return sorted.map((item, i) => ({ ...item, color: colors[i % colors.length] }));
  }, [shipments]);

  const handleShowHistory = (shipment: Shipment) => {
    setSelectedShipment(shipment);
    setIsHistoryModalOpen(true);
  };
  
  const handleOpenAttachmentModal = (shipment: Shipment) => {
    setSelectedShipment(shipment);
    setAttachmentModalOpen(true);
  };
  
  const handleSaveAttachment = async (data: any) => {
    if (!selectedShipment) return;
    if (onUpdateAttachment) {
      await onUpdateAttachment(selectedShipment.id, data);
    }
    setAttachmentModalOpen(false);
    setSelectedShipment(null);
  };

  const handleShowCargoDetails = (cargo: Cargo) => {
    setDetailsModalCargo(cargo);
  };

  return (
    <>
      <Header title="Histórico de Embarques">
        <div className="flex flex-wrap items-center gap-3">
          {canImportAtuaCtrc && (
            <button
              type="button"
              onClick={() => setIsAtuaImportModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-md shadow-emerald-600/20 transition-all cursor-pointer active:scale-95 whitespace-nowrap"
              title="Importar planilha CTRC Detalhado do Atua (.xls / .xlsx) para o Histórico de Embarques, Relatórios e Financeiro"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Importar CTRC Detalhado (Atua)</span>
            </button>
          )}
          <CancellationReasonChart data={cancellationReasonData} />
        </div>
      </Header>
      <ShipmentHistoryFilter 
        shipments={shipments} 
        cargos={cargos}
        activeStatus={activeStatus} 
        onStatusChange={setActiveStatus}
        startDate={startDate}
        endDate={endDate}
        onStartDateChange={setStartDate}
        onEndDateChange={setEndDate}
        marginOperator={marginOperator}
        onMarginOperatorChange={setMarginOperator}
        marginValue={marginValue}
        onMarginValueChange={setMarginValue}
        stays={stays}
        filterCte={filterCte}
        onFilterCteChange={setFilterCte}
        filterNfe={filterNfe}
        onFilterNfeChange={setFilterNfe}
        filterMdfe={filterMdfe}
        onFilterMdfeChange={setFilterMdfe}
        filterId={filterId}
        onFilterIdChange={setFilterId}
        filterSolicitante={filterSolicitante}
        onFilterSolicitanteChange={setFilterSolicitante}
        users={users}
      />
      <ShipmentTable 
        shipments={filteredShipments} 
        cargos={cargos}
        drivers={drivers}
        users={users}
        vehicles={vehicles}
        onShowHistory={handleShowHistory}
        onAttach={handleOpenAttachmentModal} // Allow viewing attachments
        onShowCargoDetails={handleShowCargoDetails}
        onDelete={onDeleteShipment}
        onRevertStatus={onRevertStatus}
        currentUser={currentUser}
        activeStatus={activeStatus}
        clients={clients}
        products={products}
        companyLogo={null} // History doesn't typically need PDF generation but the prop is required
        onDeleteAttachment={onDeleteAttachment}
        onUpdatePrice={onUpdatePrice}
        onUpdateShipmentData={onUpdateShipmentData}
        onCreateShipment={onCreateShipment}
        filterCte={filterCte}
        onFilterCteChange={setFilterCte}
        hideIdFilter={true}
        hideSolicitanteFilter={true}
        extraToolbarFilters={
          <ShipmentHistoryInlineFilters
            shipments={shipments}
            users={users}
            filterId={filterId}
            onFilterIdChange={setFilterId}
            filterSolicitante={filterSolicitante}
            onFilterSolicitanteChange={setFilterSolicitante}
            startDate={startDate}
            onStartDateChange={setStartDate}
            endDate={endDate}
            onEndDateChange={setEndDate}
            marginOperator={marginOperator}
            onMarginOperatorChange={setMarginOperator}
            marginValue={marginValue}
            onMarginValueChange={setMarginValue}
            hasActiveFilters={Boolean(filterId || filterSolicitante || startDate || endDate || marginOperator || marginValue || filterCte || filterNfe || filterMdfe)}
            onClearAll={() => {
              setFilterId('');
              setFilterSolicitante('');
              setStartDate('');
              setEndDate('');
              setMarginOperator('');
              setMarginValue('');
              setFilterCte('');
              setFilterNfe('');
              setFilterMdfe('');
            }}
          />
        }
      />
      {selectedShipment && (
        <HistoryModal
            isOpen={isHistoryModalOpen}
            onClose={() => setIsHistoryModalOpen(false)}
            history={selectedShipment.history}
            users={users}
            title={`Histórico do Embarque ${selectedShipment.id}`}
        />
      )}
      {selectedShipment && (
        <AttachmentModal
            isOpen={isAttachmentModalOpen}
            onClose={() => setAttachmentModalOpen(false)}
            onSave={handleSaveAttachment}
            shipment={shipments.find(s => s.id === selectedShipment.id) || selectedShipment}
            cargo={findCargoById(cargos, selectedShipment.cargoId)}
            documentName="Documento"
            currentUser={currentUser}
            requiresRiskManagement={
              checkRequiresRiskManagement(
                findCargoById(cargos, selectedShipment.cargoId),
                findProductForCargo(products, findCargoById(cargos, selectedShipment.cargoId))
              )
            }
            products={products}
            clients={clients}
            users={users}
            riskQueryOptions={riskQueryOptions}
            onUpdateShipmentData={onUpdateShipmentData}
            onDeleteAttachment={onDeleteAttachment}
        />
      )}

       {detailsModalCargo && (
          <CargoDetailsModal
            isOpen={!!detailsModalCargo}
            onClose={() => setDetailsModalCargo(null)}
            cargo={detailsModalCargo}
            client={clients.find(c => c.id === detailsModalCargo.clientId)}
            product={products.find(p => p.id === detailsModalCargo.productId)}
            commercialUser={users.find(u => u.id === detailsModalCargo?.createdById)}
            stays={stays}
            shipments={shipments}
            currentUser={currentUser}
          />
      )}

      <AtuaCtrcHistoricalImportModal
        isOpen={isAtuaImportModalOpen}
        onClose={() => setIsAtuaImportModalOpen(false)}
        clients={clients}
        products={products}
        cargos={cargos}
        shipments={shipments}
        branches={branches}
        currentUser={currentUser}
        onSyncCompleted={onRefreshData}
      />
    </>
  );
};

export default ShipmentHistoryPage;
