import { Categoria, FuelType, Lancamento, TipoLancamento, Vehicle, WorkShift } from '@/types';

export interface VehicleStatsInput {
  nome: string;
  placa: string;
  receitas: number;
  despesas: number;
  saldo: number;
  totalMinutes: number;
  ganhoPorHora: number;
}

export interface FormattedTransactionMetrics {
  lancamento: Lancamento;
  vehicle?: Vehicle;
  categoria?: Categoria;
  isMultiple: boolean;
  groupSize: number;
  odometer: number | null;
  kmRodados: number | null;
  groupTotalKm: number | null;
  valuePerKm: number | null;
  workedMinutes: number | null;
  earningPerHour: number | null;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function formatDateBr(dateStr?: string): string {
  if (!dateStr) return '-';
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return dateStr;
  const d = String(dt.getDate()).padStart(2, '0');
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const y = dt.getFullYear();
  return `${d}/${m}/${y}`;
}

function formatDateTimeBr(isoStr?: string): string {
  if (!isoStr) return '-';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return isoStr;
  const d = String(dt.getDate()).padStart(2, '0');
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const y = dt.getFullYear();
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${d}/${m}/${y} ${hh}:${mm}`;
}

export function formatTipoLabel(tipo: TipoLancamento): string {
  if (tipo === 'receita') return 'Receita';
  if (tipo === 'pessoal') return 'Uso Pessoal';
  return 'Despesa';
}

export function formatVehicleTypeLabel(type?: Vehicle['type']): string {
  if (type === 'rented') return 'Alugado';
  if (type === 'own') return 'Próprio';
  return '-';
}

export function formatVehicleCategoryLabel(category?: Vehicle['vehicle_category']): string {
  if (category === 'car') return 'Carro';
  if (category === 'motorcycle') return 'Moto';
  if (category === 'truck') return 'Caminhão';
  if (category === 'other') return 'Outro';
  return '-';
}

export function formatVehicleStatusLabel(status?: Vehicle['status']): string {
  if (status === 'active') return 'Ativo';
  if (status === 'sold') return 'Vendido';
  if (status === 'deactivated') return 'Desativado';
  return '-';
}

export function formatFuelTypeLabel(fuel?: FuelType): string {
  if (fuel === 'gasolina') return 'Gasolina';
  if (fuel === 'etanol') return 'Etanol';
  if (fuel === 'diesel') return 'Diesel';
  if (fuel === 'flex') return 'Flex';
  if (fuel === 'gnv') return 'GNV';
  if (fuel === 'eletrico') return 'Elétrico';
  return '-';
}

export function formatShiftStatusLabel(status?: WorkShift['status']): string {
  if (status === 'open') return 'Em andamento';
  if (status === 'paused') return 'Pausado';
  if (status === 'closed') return 'Encerrado';
  return 'Encerrado';
}

export function formatMinutesLabel(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || minutes <= 0) return '-';
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) return `${mins}m`;
  return `${hours}h ${mins}m`;
}

function getShiftDurationMinutes(shift: WorkShift): number {
  if (!shift.start_time || !shift.end_time) return 0;
  const start = new Date(`2000-01-01T${shift.start_time}`);
  const end = new Date(`2000-01-01T${shift.end_time}`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  let diff = (end.getTime() - start.getTime()) / (1000 * 60);
  if (diff < 0) diff += 24 * 60; // overnight shift safety
  const pause = Number(shift.pause_duration_minutes) || 0;
  return Math.max(0, diff - pause);
}

/**
 * Splits group totals (such as km_rodados or worked minutes) proportionally according
 * to each member's monetary value. The final member receives the rounding residual so
 * the sum across all members always matches the exact group total.
 */
function distributeProportionally(
  members: Lancamento[],
  totalAmount: number,
  decimals: number = 2,
): Map<string, number> {
  const result = new Map<string, number>();
  if (members.length === 0) return result;
  if (members.length === 1) {
    result.set(members[0].id, roundTo(totalAmount, decimals));
    return result;
  }

  const ordered = [...members].sort((a, b) => a.id.localeCompare(b.id));
  const totalValor = ordered.reduce((acc, m) => acc + Math.max(0, Number(m.valor) || 0), 0);
  let allocated = 0;

  ordered.forEach((member, idx) => {
    if (idx === ordered.length - 1) {
      result.set(member.id, roundTo(totalAmount - allocated, decimals));
    } else {
      const proportion =
        totalValor > 0 ? Math.max(0, Number(member.valor) || 0) / totalValor : 1 / ordered.length;
      const share = roundTo(totalAmount * proportion, decimals);
      allocated = roundTo(allocated + share, decimals);
      result.set(member.id, share);
    }
  });

  return result;
}

/**
 * Computes proportional `km_rodados` for each entry in multiple-category groups strictly
 * for reporting purposes, without mutating stored application records.
 */
export function computeProportionalKmMap(
  targetLancamentos: Lancamento[],
  allLancamentos: Lancamento[],
): { itemKmMap: Map<string, number | null>; groupTotalKmMap: Map<string, number | null>; groupSizeMap: Map<string, number> } {
  const groups = new Map<string, Lancamento[]>();
  const source = allLancamentos.length > 0 ? allLancamentos : targetLancamentos;

  for (const item of source) {
    if (!item.group_id) continue;
    const list = groups.get(item.group_id);
    if (list) list.push(item);
    else groups.set(item.group_id, [item]);
  }

  // Ensure every target grouped item is present even if allLancamentos was partial
  for (const item of targetLancamentos) {
    if (!item.group_id) continue;
    const list = groups.get(item.group_id) ?? [];
    if (!list.some((m) => m.id === item.id)) {
      list.push(item);
      groups.set(item.group_id, list);
    }
  }

  const itemKmMap = new Map<string, number | null>();
  const groupTotalKmMap = new Map<string, number | null>();
  const groupSizeMap = new Map<string, number>();

  for (const [groupId, members] of groups.entries()) {
    groupSizeMap.set(groupId, members.length);
    const kmEntries = members.filter(
      (m) => m.km_rodados !== undefined && m.km_rodados !== null && !Number.isNaN(Number(m.km_rodados)),
    );
    if (kmEntries.length === 0) {
      groupTotalKmMap.set(groupId, null);
      members.forEach((m) => itemKmMap.set(m.id, null));
      continue;
    }

    const totalKm = roundTo(
      kmEntries.reduce((acc, m) => acc + Number(m.km_rodados || 0), 0),
      2,
    );
    groupTotalKmMap.set(groupId, totalKm);

    const distributed = distributeProportionally(members, totalKm, 2);
    for (const [id, share] of distributed.entries()) {
      itemKmMap.set(id, share);
    }
  }

  for (const item of targetLancamentos) {
    if (!item.group_id) {
      const hasKm =
        item.km_rodados !== undefined && item.km_rodados !== null && !Number.isNaN(Number(item.km_rodados));
      itemKmMap.set(item.id, hasKm ? roundTo(Number(item.km_rodados), 2) : null);
    }
  }

  return { itemKmMap, groupTotalKmMap, groupSizeMap };
}

export function buildFormattedTransactionMetrics(
  filteredLancamentos: Lancamento[],
  allLancamentos: Lancamento[],
  vehicles: Vehicle[],
  categorias: Categoria[],
  workShifts: WorkShift[],
): FormattedTransactionMetrics[] {
  const vehicleById = new Map<string, Vehicle>(vehicles.map((v) => [v.id, v]));
  const categoriaById = new Map<string, Categoria>(categorias.map((c) => [c.id, c]));
  const { itemKmMap, groupTotalKmMap, groupSizeMap } = computeProportionalKmMap(
    filteredLancamentos,
    allLancamentos,
  );

  // Build group map for proportional shift-time distribution
  const groupMembersMap = new Map<string, Lancamento[]>();
  const source = allLancamentos.length > 0 ? allLancamentos : filteredLancamentos;
  for (const item of source) {
    if (!item.group_id) continue;
    const list = groupMembersMap.get(item.group_id);
    if (list) list.push(item);
    else groupMembersMap.set(item.group_id, [item]);
  }

  const groupMinutesDistribution = new Map<string, number>();
  for (const [groupId, members] of groupMembersMap.entries()) {
    const linkedShifts = workShifts.filter((s) => s.group_id === groupId);
    const totalMins = linkedShifts.reduce((acc, s) => acc + getShiftDurationMinutes(s), 0);
    if (totalMins > 0) {
      const dist = distributeProportionally(members, totalMins, 1);
      for (const [id, mins] of dist.entries()) {
        groupMinutesDistribution.set(id, mins);
      }
    }
  }

  return filteredLancamentos.map((l) => {
    const vehicle = (l.vehicle_id ? vehicleById.get(l.vehicle_id) : undefined) ?? l.vehicles;
    const categoria = categoriaById.get(l.categoria_id) ?? l.categorias;
    const groupSize = l.group_id ? (groupSizeMap.get(l.group_id) ?? 1) : 1;
    const isMultiple = Boolean(l.group_id) && groupSize > 1;
    const rawOdo = l.tipo === 'receita' ? l.odometro_receita : l.odometer;
    const odometer =
      rawOdo !== undefined && rawOdo !== null && !Number.isNaN(Number(rawOdo)) ? Number(rawOdo) : null;
    const kmRodados = itemKmMap.get(l.id) ?? null;
    const groupTotalKm = isMultiple && l.group_id ? (groupTotalKmMap.get(l.group_id) ?? null) : null;
    const valor = Number(l.valor) || 0;
    const valuePerKm = kmRodados !== null && kmRodados > 0 ? roundTo(valor / kmRodados, 2) : null;

    let workedMinutes: number | null = null;
    if (l.group_id && groupMinutesDistribution.has(l.id)) {
      workedMinutes = groupMinutesDistribution.get(l.id) ?? null;
    } else if (!l.group_id) {
      const linked = workShifts.filter((s) => s.group_id === l.id || (l.shift_id && s.id === l.shift_id));
      const mins = linked.reduce((acc, s) => acc + getShiftDurationMinutes(s), 0);
      if (mins > 0) workedMinutes = roundTo(mins, 1);
    }

    const earningPerHour =
      l.tipo === 'receita' && workedMinutes !== null && workedMinutes > 0 && valor > 0
        ? roundTo(valor / (workedMinutes / 60), 2)
        : null;

    return {
      lancamento: l,
      vehicle,
      categoria,
      isMultiple,
      groupSize,
      odometer,
      kmRodados,
      groupTotalKm,
      valuePerKm,
      workedMinutes,
      earningPerHour,
    };
  });
}

export function buildExportTransactionRows(metrics: FormattedTransactionMetrics[]): Record<string, string | number>[] {
  return metrics.map((m) => {
    const l = m.lancamento;
    const v = m.vehicle;
    const c = m.categoria;
    return {
      'Data': formatDateBr(l.data),
      'Data de Criação': formatDateTimeBr(l.created_at),
      'Tipo': formatTipoLabel(l.tipo),
      'Categoria': c?.nome || (l.tipo === 'pessoal' ? 'Uso Pessoal' : '-'),
      'Categoria Dedutível': c?.is_deductible === true ? 'Sim' : c?.is_deductible === false ? 'Não' : '-',
      'Descrição': l.observacao || '-',
      'Valor': roundTo(Number(l.valor) || 0, 2),
      'Lançamento Múltiplo': m.isMultiple ? 'Sim' : 'Não',
      'Itens no Grupo': m.groupSize,
      'Grupo': l.group_id || '',
      'Veículo': v?.name || '-',
      'Placa': v?.plate || '-',
      'Categoria do Veículo': formatVehicleCategoryLabel(v?.vehicle_category),
      'Tipo de Veículo': formatVehicleTypeLabel(v?.type),
      'Status do Veículo': formatVehicleStatusLabel(v?.status),
      'Odômetro Inicial do Veículo': v ? Number(v.initial_odometer || 0) : '-',
      'Combustível Padrão do Veículo': formatFuelTypeLabel(v?.fuel_type),
      'Odômetro': m.odometer ?? '-',
      'KM Rodados': m.kmRodados ?? '-',
      'KM Total do Grupo': m.groupTotalKm ?? '-',
      'Valor por KM': m.valuePerKm ?? '-',
      'Combustível': formatFuelTypeLabel(l.fuel_type),
      'Litros': l.fuel_liters != null ? roundTo(Number(l.fuel_liters), 3) : '-',
      'Valor por Litro': l.fuel_price_per_liter != null ? roundTo(Number(l.fuel_price_per_liter), 3) : '-',
      'Tanque Cheio': l.is_full_tank === true ? 'Sim' : l.is_full_tank === false ? 'Não' : '',
      'Tempo Trabalhado': formatMinutesLabel(m.workedMinutes),
      'Minutos Trabalhados': m.workedMinutes ?? '-',
      'Ganho por Hora': m.earningPerHour ?? '-',
    };
  });
}

export function buildExportCategoryRows(metrics: FormattedTransactionMetrics[]): Record<string, string | number>[] {
  const buckets = new Map<
    string,
    {
      categoria: string;
      tipo: TipoLancamento;
      dedutivel: string;
      quantidade: number;
      valorTotal: number;
      kmTotal: number;
      hasKm: boolean;
      litrosTotal: number;
      hasLitros: boolean;
    }
  >();

  for (const m of metrics) {
    const l = m.lancamento;
    const catName = m.categoria?.nome || (l.tipo === 'pessoal' ? 'Uso Pessoal' : 'Sem categoria');
    const key = `${l.tipo}::${l.categoria_id || catName}`;
    const existing = buckets.get(key) ?? {
      categoria: catName,
      tipo: l.tipo,
      dedutivel: m.categoria?.is_deductible === true ? 'Sim' : m.categoria?.is_deductible === false ? 'Não' : '-',
      quantidade: 0,
      valorTotal: 0,
      kmTotal: 0,
      hasKm: false,
      litrosTotal: 0,
      hasLitros: false,
    };

    existing.quantidade += 1;
    existing.valorTotal = roundTo(existing.valorTotal + (Number(l.valor) || 0), 2);
    if (m.kmRodados !== null) {
      existing.kmTotal = roundTo(existing.kmTotal + m.kmRodados, 2);
      existing.hasKm = true;
    }
    if (l.fuel_liters != null && Number(l.fuel_liters) > 0) {
      existing.litrosTotal = roundTo(existing.litrosTotal + Number(l.fuel_liters), 3);
      existing.hasLitros = true;
    }
    buckets.set(key, existing);
  }

  return Array.from(buckets.values())
    .sort((a, b) => b.valorTotal - a.valorTotal)
    .map((b) => ({
      'Categoria': b.categoria,
      'Tipo': formatTipoLabel(b.tipo),
      'Dedutível': b.dedutivel,
      'Lançamentos': b.quantidade,
      'Valor Total': b.valorTotal,
      'KM Rodados': b.hasKm ? b.kmTotal : '-',
      'Valor por KM': b.hasKm && b.kmTotal > 0 ? roundTo(b.valorTotal / b.kmTotal, 2) : '-',
      'Litros Total': b.hasLitros ? b.litrosTotal : '-',
    }));
}

export function buildExportVehicleRows(
  vehicleStats: VehicleStatsInput[],
  vehicles: Vehicle[],
  metrics: FormattedTransactionMetrics[],
  vehicleCostById?: Record<string, {
    ownershipLabel: string;
    ownershipType: 'paid_off' | 'financed' | 'rented';
    runningCostInPeriod: number;
    rentalInPeriod: number;
    installmentInPeriod: number;
    depreciationPeriod: number;
    estimatedValue: number;
    installmentsPaid: number;
    installmentsRemaining: number;
    installmentsTotal: number;
    remainingBalance: number;
    nextPlannedInstallmentDate: string | null;
    nextPlannedRentalDate: string | null;
    contractKmLimit: number | null;
  }>,
): Record<string, string | number>[] {
  const kmByVehicleKey = new Map<string, number>();
  for (const m of metrics) {
    if (!m.vehicle || m.kmRodados === null) continue;
    const key = m.vehicle.id;
    kmByVehicleKey.set(key, roundTo((kmByVehicleKey.get(key) ?? 0) + m.kmRodados, 2));
  }

  return vehicleStats.map((vs) => {
    const veh = vehicles.find(
      (v) => v.name === vs.nome && (!vs.placa || v.plate === vs.placa),
    );
    const totalKm = veh && kmByVehicleKey.has(veh.id) ? kmByVehicleKey.get(veh.id)! : null;
    const costInfo = veh && vehicleCostById ? vehicleCostById[veh.id] : undefined;

    const baseRow: Record<string, string | number> = {
      'Veículo': vs.nome,
      'Placa': vs.placa || veh?.plate || '-',
      'Categoria do Veículo': formatVehicleCategoryLabel(veh?.vehicle_category),
      'Tipo': formatVehicleTypeLabel(veh?.type),
      'Status': formatVehicleStatusLabel(veh?.status),
      'Odômetro Inicial': veh ? Number(veh.initial_odometer || 0) : 0,
      'Combustível': formatFuelTypeLabel(veh?.fuel_type),
      'Valor do Contrato': veh?.contract_value != null ? roundTo(Number(veh.contract_value), 2) : '-',
      'Início do Contrato': formatDateBr(veh?.contract_start_date),
      'Fim do Contrato': formatDateBr(veh?.contract_end_date),
      'KM Inicial do Contrato': veh?.contract_initial_km != null ? Number(veh.contract_initial_km) : '-',
      'Limite de KM do Contrato': veh?.contract_km_limit != null ? Number(veh.contract_km_limit) : '-',
      'Meta de Lucro': veh?.profit_goal != null ? roundTo(Number(veh.profit_goal), 2) : '-',
      'Reserva de Manutenção': veh?.maintenance_reserve != null ? roundTo(Number(veh.maintenance_reserve), 2) : '-',
      'Receitas': roundTo(vs.receitas, 2),
      'Despesas': roundTo(vs.despesas, 2),
      'Saldo': roundTo(vs.saldo, 2),
      'KM Rodados': totalKm ?? '-',
      'Tempo Trabalhado': formatMinutesLabel(vs.totalMinutes),
      'Ganho por Hora': vs.ganhoPorHora > 0 ? roundTo(vs.ganhoPorHora, 2) : '-',
      'Cadastrado em': formatDateBr(veh?.created_at),
    };

    if (costInfo) {
      baseRow['Posse'] = costInfo.ownershipLabel;
      baseRow['Custo de Rodar'] = roundTo(costInfo.runningCostInPeriod, 2);
      baseRow['Aluguel no Período'] = roundTo(costInfo.rentalInPeriod, 2);
      baseRow['Parcela no Período'] = roundTo(costInfo.installmentInPeriod, 2);
      baseRow['Depreciação Estimada (não sai do saldo)'] = roundTo(costInfo.depreciationPeriod, 2);
      baseRow['Valor Estimado (Patrimônio)'] =
        costInfo.ownershipType === 'paid_off' && costInfo.estimatedValue > 0
          ? roundTo(costInfo.estimatedValue, 2)
          : '-';
      baseRow['Parcelas (Pagas/Restantes)'] =
        costInfo.ownershipType === 'financed' && costInfo.installmentsTotal > 0
          ? `${costInfo.installmentsPaid} pagas / ${costInfo.installmentsRemaining} restantes`
          : '-';
      baseRow['Falta Pagar (Financiamento)'] =
        costInfo.ownershipType === 'financed' && costInfo.installmentsTotal > 0
          ? roundTo(costInfo.remainingBalance, 2)
          : '-';
      const nextDueDate =
        costInfo.ownershipType === 'financed'
          ? costInfo.nextPlannedInstallmentDate
          : costInfo.ownershipType === 'rented'
            ? costInfo.nextPlannedRentalDate
            : null;
      baseRow['Próximo Vencimento Previsto'] = nextDueDate ? formatDateBr(nextDueDate) : '-';
      baseRow['Franquia de KM'] = costInfo.contractKmLimit != null ? costInfo.contractKmLimit : '-';
    }

    return baseRow;
  });
}

export function buildExportShiftRows(
  shifts: WorkShift[],
  vehicles: Vehicle[],
): Record<string, string | number>[] {
  const vehicleById = new Map<string, Vehicle>(vehicles.map((v) => [v.id, v]));
  return [...shifts]
    .sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return (b.start_time || '').localeCompare(a.start_time || '');
    })
    .map((s) => {
      const veh = vehicleById.get(s.vehicle_id);
      const mins = getShiftDurationMinutes(s);
      const startOdo = s.start_odometer ?? s.odometer ?? null;
      const endOdo = s.end_odometer ?? null;
      const kmShift =
        startOdo !== null && endOdo !== null && endOdo >= startOdo ? roundTo(endOdo - startOdo, 2) : null;
      return {
        'Data': formatDateBr(s.date),
        'Tipo': s.type === 'personal' ? 'Uso Pessoal' : 'Trabalho',
        'Status': formatShiftStatusLabel(s.status),
        'Veículo': veh?.name || '-',
        'Placa': veh?.plate || '-',
        'Início': s.start_time ? s.start_time.substring(0, 5) : '-',
        'Fim': s.end_time ? s.end_time.substring(0, 5) : '-',
        'Pausa (min)': s.pause_duration_minutes != null ? Number(s.pause_duration_minutes) : 0,
        'Tempo Trabalhado': formatMinutesLabel(mins),
        'Minutos Trabalhados': mins > 0 ? roundTo(mins, 1) : '-',
        'Odômetro Inicial': startOdo ?? '-',
        'Odômetro Final': endOdo ?? '-',
        'KM do Turno': kmShift ?? '-',
        'Meta': s.goal != null ? roundTo(Number(s.goal), 2) : '-',
        'Grupo': s.group_id || '',
      };
    });
}
