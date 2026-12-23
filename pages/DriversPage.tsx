import React, { useState, useRef, useMemo } from 'react';
import * as XLSX from 'xlsx';
import Header from '../components/Header';
import DriverTable from '../components/DriverTable';
import DriverFormModal, { type DriverFormTab } from '../components/DriverFormModal';
import DriverCorporateSheet from '../components/DriverCorporateSheet';
import DriverFilter, { DriverFilters } from '../components/DriverFilter';
import ShipmentHistoryModal from '../components/ShipmentHistoryModal';
import AtuaDriversImportModal from '../components/AtuaDriversImportModal';
import type { Cargo, Client, Driver, Owner, Product, ProfilePermissions, Shipment, User, Vehicle } from '../types';
import { DriverClassification } from '../types';
import { can, isAdminUser } from '../auth';
import { FileSpreadsheet, ShieldCheck } from 'lucide-react';
import { RdoNacionalModal } from '../components/RdoNacionalModal';
import { SigaGrModal } from '../components/SigaGrModal';
import { RegistrationHistoryModal } from '../components/RegistrationHistoryModal';
import { matchDriverShipments } from '../utils/atuaDriversImportParser';
import { normalizeCpfDigits } from '../services/driverExtendedProfileService';
import type { AtuaDriversSyncExecutionResult } from '../services/atuaDriversSyncService';
import { useToast } from '../hooks/useToast';
import { registrationHistoryService } from '../services/registrationHistoryService';

interface DriversPageProps {
  drivers: Driver[];
  setDrivers: React.Dispatch<React.SetStateAction<Driver[]>>;
  onSaveDriver: (driverData: Driver | Omit<Driver, 'id'>) => void;
  owners: Owner[];
  setOwners?: React.Dispatch<React.SetStateAction<Owner[]>>;
  vehicles?: Vehicle[];
  setVehicles?: React.Dispatch<React.SetStateAction<Vehicle[]>>;
  clients?: Client[];
  products?: Product[];
  currentUser: User;
  profilePermissions: ProfilePermissions;
  shipments: Shipment[];
  cargos: Cargo[];
  users?: User[];
}

const DriversPage: React.FC<DriversPageProps> = ({
  drivers,
  setDrivers,
  onSaveDriver,
  owners,
  setOwners,
  vehicles = [],
  setVehicles,
  clients = [],
  products = [],
  currentUser,
  profilePermissions,
  shipments,
  cargos,
  users = [],
}) => {
  const { showToast } = useToast();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalInitialTab, setModalInitialTab] = useState<DriverFormTab>('pessoal');
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [isAtuaImportOpen, setIsAtuaImportOpen] = useState(false);
  const [isRdoModalOpen, setIsRdoModalOpen] = useState(false);
  const [isSigaModalOpen, setIsSigaModalOpen] = useState(false);
  const [driverToEdit, setDriverToEdit] = useState<Driver | null>(null);
  const [selectedDriverSheetId, setSelectedDriverSheetId] = useState<string | null>(null);
  const [sheetFocusTrips, setSheetFocusTrips] = useState(false);
  const [selectedDriverForHistory, setSelectedDriverForHistory] = useState<Driver | null>(null);
  const [actionHistoryTarget, setActionHistoryTarget] = useState<Driver | null>(null);

  const [filters, setFilters] = useState<DriverFilters>({
    id: '',
    name: '',
    cpf: '',
    cnh: '',
    phone: '',
    cityState: '',
    plate: '',
    ddd: [],
    classification: [],
    ownerNames: [],
    status: [],
  });
  const fileInputRef = useRef<HTMLInputElement>(null);

  const canCreate = can('create', currentUser, 'drivers', profilePermissions);
  const canUpdate = can('update', currentUser, 'drivers', profilePermissions);
  const canDelete = can('delete', currentUser, 'drivers', profilePermissions);
  const canImportAtuaDrivers = isAdminUser(currentUser);

  const filteredDrivers = useMemo(() => {
    const cpfFilterDigits = filters.cpf.replace(/\D/g, '');
    const cityFilter = filters.cityState.trim().toLowerCase();
    const plateFilter = filters.plate.trim().toLowerCase();

    return drivers.filter(driver => {
      const idMatch =
        !filters.id ||
        (driver.id && driver.id.toLowerCase().includes(filters.id.toLowerCase())) ||
        (driver.codigoAtua && driver.codigoAtua.toLowerCase().includes(filters.id.toLowerCase()));
      const nameMatch = !filters.name || driver.name.toLowerCase().includes(filters.name.toLowerCase());
      const cpfMatch =
        !filters.cpf ||
        (driver.cpf || '').includes(filters.cpf) ||
        (cpfFilterDigits.length > 0 && normalizeCpfDigits(driver.cpf).includes(cpfFilterDigits));
      const cnhMatch = !filters.cnh || (driver.cnh || '').includes(filters.cnh);
      const phoneMatch =
        !filters.phone ||
        (driver.phone || '').includes(filters.phone) ||
        (driver.secondaryPhone || '').includes(filters.phone);

      const cityStateStr = `${driver.city || ''} ${driver.state || ''} ${driver.address || ''}`.toLowerCase();
      const cityMatch = !cityFilter || cityStateStr.includes(cityFilter);

      const plateStr = `${driver.vehiclePlate || ''} ${driver.vehicleBrand || ''} ${driver.vehicleModel || ''} ${driver.vehicleSetType || ''}`.toLowerCase();
      const plateMatch = !plateFilter || plateStr.includes(plateFilter);

      const driverDdd = (driver.phone || '').replace(/\D/g, '').substring(0, 2);
      const dddMatch = filters.ddd.length === 0 || filters.ddd.includes(driverDdd);

      const classificationMatch =
        filters.classification.length === 0 || filters.classification.includes(driver.classification);

      const ownerName = owners.find(o => o.id === driver.ownerId)?.name || driver.ownerName || '';
      const ownerMatch = filters.ownerNames.length === 0 || filters.ownerNames.includes(ownerName);

      let statusMatch = true;
      if (filters.status.length > 0) {
        const isDriverActive = driver.active ? 'Ativo' : 'Restrito';
        statusMatch = filters.status.includes(isDriverActive);
      }

      return (
        idMatch &&
        nameMatch &&
        cpfMatch &&
        cnhMatch &&
        phoneMatch &&
        cityMatch &&
        plateMatch &&
        dddMatch &&
        classificationMatch &&
        ownerMatch &&
        statusMatch
      );
    });
  }, [drivers, owners, filters]);

  const selectedDriverForSheet = useMemo(
    () => (selectedDriverSheetId ? drivers.find(d => d.id === selectedDriverSheetId) || null : null),
    [drivers, selectedDriverSheetId]
  );

  const handleOpenDriverSheet = (driver: Driver, focusTrips = false) => {
    setSelectedDriverSheetId(driver.id);
    setSheetFocusTrips(focusTrips);
  };

  const handleOpenModal = () => {
    setDriverToEdit(null);
    setModalInitialTab('pessoal');
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
  };

  const handleEditDriver = (driver: Driver, initialTab: DriverFormTab = 'pessoal') => {
    setDriverToEdit(driver);
    setModalInitialTab(initialTab);
    setIsModalOpen(true);
  };

  const handleShowHistory = (driver: Driver) => {
    setSelectedDriverForHistory(driver);
    setIsHistoryModalOpen(true);
  };

  const driverShipmentHistory = useMemo(() => {
    if (!selectedDriverForHistory) return [];
    return matchDriverShipments(selectedDriverForHistory, shipments, vehicles).shipments;
  }, [selectedDriverForHistory, shipments, vehicles]);

  const handleDeleteDriver = (driverId: string) => {
    if (window.confirm('Tem certeza que deseja excluir este motorista?')) {
      setDrivers(prev => prev.filter(d => d.id !== driverId));
    }
  };

  const handleSaveDriver = (driver: Driver | Omit<Driver, 'id'>) => {
    onSaveDriver(driver);
    handleCloseModal();
  };

  const handleAtuaSyncComplete = (result: AtuaDriversSyncExecutionResult) => {
    setDrivers(result.finalDriversList);
    if (setVehicles && result.createdVehicles.length > 0) {
      setVehicles(result.finalVehiclesList);
    }
    if (setOwners && result.createdOwners.length > 0) {
      setOwners(result.finalOwnersList);
    }

    const parts = [
      `${result.createdDrivers.length} motorista(s) cadastrado(s)`,
      `${result.updatedDrivers.length} motorista(s) enriquecido(s) por CPF`,
    ];
    if (result.createdVehicles.length > 0) parts.push(`${result.createdVehicles.length} veículo(s) novo(s)`);
    if (result.createdOwners.length > 0) parts.push(`${result.createdOwners.length} proprietário(s) novo(s)`);

    showToast(`Sincronização Atua concluída: ${parts.join(' · ')}.`, 'success');

    if (result.createdDrivers[0] || result.updatedDrivers[0]) {
      const sample = result.createdDrivers[0] || result.updatedDrivers[0];
      void registrationHistoryService.recordAction(
        'driver',
        sample.id,
        `Importação Atua em lote: ${parts.join(', ')}.`,
        currentUser
      );
    }
  };

  const handleExport = () => {
    const headers = [
      'id',
      'codigoAtua',
      'name',
      'cpf',
      'cnh',
      'cnhCategory',
      'cnhExpirationDate',
      'phone',
      'city',
      'state',
      'address',
      'cep',
      'vehiclePlate',
      'vehicleBrand',
      'vehicleModel',
      'vehicleSetType',
      'ownerName',
      'classification',
      'atuaRiskStatus',
    ];
    const csvRows = [
      headers.join(','),
      ...drivers.map(driver =>
        headers.map(header => `"${String((driver as any)[header] ?? '').replace(/"/g, '""')}"`).join(',')
      ),
    ];
    const csvString = csvRows.join('\n');
    const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', 'motoristas_completo.csv');
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleFileImport = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();

    reader.onload = (e) => {
      try {
        const processData = (allRows: any[][]) => {
          if (allRows.length < 2) {
            throw new Error('A planilha deve conter um cabeçalho e pelo menos uma linha de dados.');
          }

          const header = allRows[0].map(h => String(h || '').trim().toLowerCase());
          const dataRows = allRows.slice(1).filter(row => Array.isArray(row) && row.some(cell => cell !== null && cell !== ''));

          const findHeaderIndex = (...possibleNames: string[]): number => {
            for (const name of possibleNames) {
              const index = header.indexOf(name);
              if (index !== -1) return index;
            }
            return -1;
          };

          const colMap = {
            name: findHeaderIndex('name', 'nome', 'motorista', 'nome completo', 'nome do motorista'),
            cpf: findHeaderIndex('cpf'),
            cnh: findHeaderIndex('cnh'),
            phone: findHeaderIndex('phone', 'telefone', 'celular', 'contato'),
            classification: findHeaderIndex('classification', 'classificação', 'classificacao'),
            ownerId: findHeaderIndex('ownerid', 'owner_id', 'proprietarioid', 'proprietario_id', 'id do proprietario'),
          };

          const validDrivers: Omit<Driver, 'id'>[] = [];
          const importErrors: { row: number; message: string }[] = [];

          const cleanNumeric = (val: string) => val.replace(/\D/g, '');
          const standardizeClassification = (val: string): DriverClassification | null => {
            if (!val) return null;
            const cleanVal = val.trim().toLowerCase();
            for (const enumValue of Object.values(DriverClassification)) {
              if (enumValue.toLowerCase() === cleanVal) {
                return enumValue;
              }
            }
            return null;
          };

          dataRows.forEach((row, index) => {
            const rowNum = index + 2;
            try {
              const getValue = (key: keyof typeof colMap) => {
                const colIndex = colMap[key];
                return colIndex !== -1 ? String(row[colIndex] || '').trim() : '';
              };

              const name = getValue('name');
              const cpf = cleanNumeric(getValue('cpf'));
              const cnh = cleanNumeric(getValue('cnh'));
              const classificationStr = getValue('classification');
              let classification = standardizeClassification(classificationStr);

              if (!name || !cpf || !cnh) {
                const isRowBlank = row.every(cell => String(cell || '').trim() === '');
                if (isRowBlank) return;
                throw new Error('Nome, CPF e CNH são obrigatórios.');
              }

              if (!classification) {
                classification = DriverClassification.Terceiro;
              }

              const ownerId = getValue('ownerId');
              if (classification !== DriverClassification.Terceiro && (!ownerId || !owners.some(o => o.id === ownerId))) {
                throw new Error(`Para a classificação "${classification}", um ID de Proprietário válido é obrigatório. ID fornecido: "${ownerId}".`);
              }

              validDrivers.push({
                name,
                cpf,
                cnh,
                phone: cleanNumeric(getValue('phone')),
                classification,
                ownerId: classification === DriverClassification.Terceiro ? undefined : ownerId,
                active: true,
              });
            } catch (error: any) {
              importErrors.push({ row: rowNum, message: error.message });
            }
          });

          let summaryMessage = '';
          if (validDrivers.length > 0) {
            validDrivers.forEach(onSaveDriver);
            summaryMessage += `${validDrivers.length} motorista(s) importado(s) com sucesso!`;
          }

          if (importErrors.length > 0) {
            summaryMessage += `\n\n${importErrors.length} linha(s) com erros não foram importadas:\n`;
            const maxErrorsToShow = 15;
            const errorsToShow = importErrors.slice(0, maxErrorsToShow);
            summaryMessage += errorsToShow.map(err => `- Linha ${err.row}: ${err.message}`).join('\n');
            if (importErrors.length > maxErrorsToShow) {
              summaryMessage += `\n... e mais ${importErrors.length - maxErrorsToShow} erro(s).`;
            }
          }

          if (!summaryMessage) {
            summaryMessage = 'Nenhum dado de motorista válido foi encontrado no arquivo para importar.';
          }

          alert(summaryMessage);
        };

        const fileName = file.name.toLowerCase();
        if (fileName.endsWith('.csv')) {
          const text = e.target?.result as string;
          const cleanText = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
          const allRows = cleanText.split('\n').filter(line => line.trim() !== '').map(line => line.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/));
          processData(allRows);
        } else if (fileName.endsWith('.xls') || fileName.endsWith('.xlsx')) {
          const data = e.target?.result;
          const workbook = XLSX.read(data, { type: 'array' });
          const sheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[sheetName];
          const allRows: any[][] = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });
          processData(allRows);
        }
      } catch (error: any) {
        alert(`Erro ao processar o arquivo: ${error.message}`);
      } finally {
        if (event.target) event.target.value = '';
      }
    };

    reader.onerror = () => {
      alert('Ocorreu um erro ao ler o arquivo.');
      if (event.target) event.target.value = '';
    };

    const fileName = file.name.toLowerCase();
    if (fileName.endsWith('.csv')) {
      reader.readAsText(file);
    } else if (fileName.endsWith('.xls') || fileName.endsWith('.xlsx')) {
      reader.readAsArrayBuffer(file);
    } else {
      alert('Formato de arquivo não suportado. Por favor, use um arquivo .csv, .xls ou .xlsx');
      if (event.target) event.target.value = '';
    }
  };

  return (
    <>
      {selectedDriverForSheet ? (
        <DriverCorporateSheet
          driver={selectedDriverForSheet}
          owners={owners}
          vehicles={vehicles}
          shipments={shipments}
          cargos={cargos}
          clients={clients}
          products={products}
          focusTrips={sheetFocusTrips}
          onBack={() => {
            setSelectedDriverSheetId(null);
            setSheetFocusTrips(false);
          }}
          onEdit={canUpdate ? handleEditDriver : undefined}
          onShowActionHistory={setActionHistoryTarget}
        />
      ) : (
        <>
          <Header title="Cadastro de Motoristas">
            <button
              onClick={() => setIsRdoModalOpen(true)}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-bold flex items-center gap-1.5 shadow-sm transition-all active:scale-95 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              RDO Nacional
            </button>
            <button
              onClick={() => setIsSigaModalOpen(true)}
              className="px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-bold flex items-center gap-1.5 shadow-sm transition-all active:scale-95 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              SIGA GR
            </button>
            {canImportAtuaDrivers && (
              <button
                onClick={() => setIsAtuaImportOpen(true)}
                className="px-4 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 font-bold flex items-center gap-1.5 shadow-sm transition-all active:scale-95 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Importar Relatório Atua
              </button>
            )}
            {canCreate && (
              <>
                <button onClick={handleExport} className="px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600">
                  Exportar
                </button>
                <button onClick={handleOpenModal} className="px-4 py-2 bg-primary text-white rounded-lg hover:bg-primary-dark">
                  Adicionar Motorista
                </button>
              </>
            )}
          </Header>

          <input type="file" ref={fileInputRef} onChange={handleFileImport} className="hidden" accept=".csv,.xls,.xlsx" />

          <div>
            <DriverFilter
              drivers={drivers}
              owners={owners}
              filters={filters}
              onFilterChange={setFilters}
            />

            <DriverTable
              drivers={filteredDrivers}
              owners={owners}
              shipments={shipments}
              vehicles={vehicles}
              onViewSheet={handleOpenDriverSheet}
              onEdit={canUpdate ? handleEditDriver : undefined}
              onDelete={canDelete ? handleDeleteDriver : undefined}
              onShowHistory={handleShowHistory}
              onShowActionHistory={setActionHistoryTarget}
            />
          </div>
        </>
      )}

      {canImportAtuaDrivers && (
        <AtuaDriversImportModal
          isOpen={isAtuaImportOpen}
          onClose={() => setIsAtuaImportOpen(false)}
          existingDrivers={drivers}
          existingVehicles={vehicles}
          existingOwners={owners}
          shipments={shipments}
          onSyncComplete={handleAtuaSyncComplete}
        />
      )}

      <RegistrationHistoryModal
        isOpen={Boolean(actionHistoryTarget)}
        onClose={() => setActionHistoryTarget(null)}
        entityType="driver"
        entityId={actionHistoryTarget?.id || null}
        entityLabel={actionHistoryTarget?.name}
        users={users}
      />

      <DriverFormModal
        isOpen={isModalOpen}
        onClose={handleCloseModal}
        onSave={handleSaveDriver}
        driverToEdit={driverToEdit}
        owners={owners}
        vehicles={vehicles}
        shipments={shipments}
        cargos={cargos}
        clients={clients}
        products={products}
        initialTab={modalInitialTab}
        onShowHistory={handleShowHistory}
      />

      <ShipmentHistoryModal
        isOpen={isHistoryModalOpen}
        onClose={() => setIsHistoryModalOpen(false)}
        shipments={driverShipmentHistory}
        cargos={cargos}
        title={`Histórico de Embarques - ${selectedDriverForHistory?.name}`}
      />

      <RdoNacionalModal
        isOpen={isRdoModalOpen}
        onClose={() => setIsRdoModalOpen(false)}
        drivers={drivers}
        shipments={shipments}
        owners={owners}
        currentUser={currentUser}
      />

      <SigaGrModal
        isOpen={isSigaModalOpen}
        onClose={() => setIsSigaModalOpen(false)}
        drivers={drivers}
        shipments={shipments}
        owners={owners}
        currentUser={currentUser}
      />
    </>
  );
};

export default DriversPage;
