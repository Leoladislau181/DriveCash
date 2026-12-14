import { describe, expect, it } from 'vitest';
import {
  buildExportCategoryRows,
  buildExportShiftRows,
  buildExportTransactionRows,
  buildExportVehicleRows,
  buildFormattedTransactionMetrics,
  computeProportionalKmMap,
} from './reportExport';
import { Categoria, Lancamento, Vehicle, WorkShift } from '@/types';

const mockCategorias: Categoria[] = [
  { id: 'cat-indrive', user_id: 'u1', nome: 'inDrive', tipo: 'receita', created_at: '2026-01-01T00:00:00Z' },
  { id: 'cat-99', user_id: 'u1', nome: '99', tipo: 'receita', created_at: '2026-01-01T00:00:00Z' },
  { id: 'cat-fuel', user_id: 'u1', nome: 'Combustível', tipo: 'despesa', is_deductible: true, created_at: '2026-01-01T00:00:00Z' },
];

const mockVehicles: Vehicle[] = [
  {
    id: 'v1',
    user_id: 'u1',
    name: 'Onix Plus',
    plate: 'ABC1D23',
    type: 'rented',
    vehicle_category: 'car',
    status: 'active',
    initial_odometer: 40000,
    fuel_type: 'flex',
    contract_value: 700,
    contract_start_date: '2026-01-01',
    contract_end_date: '2026-12-31',
    contract_initial_km: 40000,
    contract_km_limit: 5000,
    profit_goal: 4000,
    maintenance_reserve: 300,
    created_at: '2026-01-01T10:00:00Z',
  },
];

const mockShifts: WorkShift[] = [
  {
    id: 's1',
    user_id: 'u1',
    vehicle_id: 'v1',
    type: 'work',
    status: 'closed',
    date: '2026-05-10',
    start_time: '08:00',
    end_time: '11:30',
    pause_duration_minutes: 30, // 180 min net
    start_odometer: 40100,
    end_odometer: 40175,
    goal: 150,
    group_id: 'grp-1',
    created_at: '2026-05-10T08:00:00Z',
  },
];

describe('reportExport', () => {
  it('divides multiple-category km proportionally by value (R$50 + R$100 with 75km -> 25km and 50km)', () => {
    const indrive: Lancamento = {
      id: 'a-indrive',
      user_id: 'u1',
      tipo: 'receita',
      categoria_id: 'cat-indrive',
      valor: 50,
      data: '2026-05-10',
      observacao: 'Manhã',
      vehicle_id: 'v1',
      group_id: 'grp-1',
      odometro_receita: 40175,
      km_rodados: 75, // even if stored entirely on one sub-item
      created_at: '2026-05-10T11:30:00Z',
    };
    const ninetyNine: Lancamento = {
      id: 'b-99',
      user_id: 'u1',
      tipo: 'receita',
      categoria_id: 'cat-99',
      valor: 100,
      data: '2026-05-10',
      observacao: 'Manhã',
      vehicle_id: 'v1',
      group_id: 'grp-1',
      odometro_receita: 40175,
      created_at: '2026-05-10T11:30:00Z',
    };

    const { itemKmMap, groupTotalKmMap } = computeProportionalKmMap([indrive, ninetyNine], [indrive, ninetyNine]);
    expect(groupTotalKmMap.get('grp-1')).toBe(75);
    expect(itemKmMap.get('a-indrive')).toBe(25);
    expect(itemKmMap.get('b-99')).toBe(50);

    // Ensure original objects were not mutated
    expect(indrive.km_rodados).toBe(75);
    expect(ninetyNine.km_rodados).toBeUndefined();
  });

  it('absorbs rounding residual on uneven splits so group KM sums accurately', () => {
    const items: Lancamento[] = ['1', '2', '3'].map((id) => ({
      id,
      user_id: 'u1',
      tipo: 'receita',
      categoria_id: 'cat-indrive',
      valor: 100,
      data: '2026-05-10',
      observacao: '',
      group_id: 'grp-3',
      km_rodados: id === '1' ? 100 : 0,
      created_at: '2026-05-10T12:00:00Z',
    }));

    const { itemKmMap } = computeProportionalKmMap(items, items);
    const total = (itemKmMap.get('1') || 0) + (itemKmMap.get('2') || 0) + (itemKmMap.get('3') || 0);
    expect(total).toBe(100);
  });

  it('builds complete transaction, category, vehicle, and shift export rows', () => {
    const indrive: Lancamento = {
      id: 'a-indrive',
      user_id: 'u1',
      tipo: 'receita',
      categoria_id: 'cat-indrive',
      valor: 50,
      data: '2026-05-10',
      observacao: 'Dia produtivo',
      vehicle_id: 'v1',
      group_id: 'grp-1',
      odometro_receita: 40175,
      km_rodados: 25,
      created_at: '2026-05-10T11:30:00Z',
    };
    const ninetyNine: Lancamento = {
      id: 'b-99',
      user_id: 'u1',
      tipo: 'receita',
      categoria_id: 'cat-99',
      valor: 100,
      data: '2026-05-10',
      observacao: 'Dia produtivo',
      vehicle_id: 'v1',
      group_id: 'grp-1',
      odometro_receita: 40175,
      km_rodados: 50,
      created_at: '2026-05-10T11:30:00Z',
    };
    const fuel: Lancamento = {
      id: 'c-fuel',
      user_id: 'u1',
      tipo: 'despesa',
      categoria_id: 'cat-fuel',
      valor: 120,
      data: '2026-05-10',
      observacao: 'Posto',
      vehicle_id: 'v1',
      odometer: 40175,
      fuel_type: 'gasolina',
      fuel_liters: 20,
      fuel_price_per_liter: 6,
      is_full_tank: true,
      created_at: '2026-05-10T12:00:00Z',
    };

    const all = [indrive, ninetyNine, fuel];
    const metrics = buildFormattedTransactionMetrics(all, all, mockVehicles, mockCategorias, mockShifts);
    const txRows = buildExportTransactionRows(metrics);

    expect(txRows[0]).toMatchObject({
      Tipo: 'Receita',
      Categoria: 'inDrive',
      Valor: 50,
      'Lançamento Múltiplo': 'Sim',
      'Itens no Grupo': 2,
      Veículo: 'Onix Plus',
      Placa: 'ABC1D23',
      'Categoria do Veículo': 'Carro',
      'Tipo de Veículo': 'Alugado',
      'Status do Veículo': 'Ativo',
      'Odômetro Inicial do Veículo': 40000,
      'Combustível Padrão do Veículo': 'Flex',
      Odômetro: 40175,
      'KM Rodados': 25,
      'KM Total do Grupo': 75,
      'Valor por KM': 2,
      'Minutos Trabalhados': 60,
      'Ganho por Hora': 50,
    });

    expect(txRows[2]).toMatchObject({
      'Categoria Dedutível': 'Sim',
      Combustível: 'Gasolina',
      Litros: 20,
      'Valor por Litro': 6,
      'Tanque Cheio': 'Sim',
    });

    const catRows = buildExportCategoryRows(metrics);
    expect(catRows.find((r) => r.Categoria === '99')?.['KM Rodados']).toBe(50);
    expect(catRows.find((r) => r.Categoria === 'inDrive')?.['KM Rodados']).toBe(25);

    const vehRows = buildExportVehicleRows(
      [{ nome: 'Onix Plus', placa: 'ABC1D23', receitas: 150, despesas: 120, saldo: 30, totalMinutes: 180, ganhoPorHora: 50 }],
      mockVehicles,
      metrics,
    );
    expect(vehRows[0]).toMatchObject({
      Tipo: 'Alugado',
      'Categoria do Veículo': 'Carro',
      'Valor do Contrato': 700,
      'Limite de KM do Contrato': 5000,
      'Meta de Lucro': 4000,
      'Reserva de Manutenção': 300,
      'KM Rodados': 75,
    });

    const shiftRows = buildExportShiftRows(mockShifts, mockVehicles);
    expect(shiftRows[0]).toMatchObject({
      Tipo: 'Trabalho',
      Status: 'Encerrado',
      'Pausa (min)': 30,
      'Minutos Trabalhados': 180,
      'KM do Turno': 75,
      Meta: 150,
    });
  });

  it('exports electric vehicles and charging transactions with Elétrico labels cleanly', () => {
    const evVehicle: Vehicle = {
      id: 'ev-1',
      user_id: 'u1',
      name: 'BYD Dolphin',
      plate: 'EVX1234',
      type: 'own',
      vehicle_category: 'car',
      fuel_type: 'eletrico',
      home_energy_rate: 0.9,
      initial_odometer: 1000,
      status: 'active',
      created_at: '2026-01-01T00:00:00Z',
    };

    const evCharge: Lancamento = {
      id: 'chg-1',
      user_id: 'u1',
      tipo: 'despesa',
      categoria_id: 'cat-recarga',
      valor: 36,
      data: '2026-05-11',
      observacao: 'Recarga em casa',
      vehicle_id: 'ev-1',
      odometer: 1260,
      fuel_type: 'eletrico',
      fuel_liters: 40,
      fuel_price_per_liter: 0.9,
      is_full_tank: true,
      created_at: '2026-05-11T10:00:00Z',
    };

    const evCats: Categoria[] = [
      { id: 'cat-recarga', user_id: 'u1', nome: 'Recarga / Energia', tipo: 'despesa', is_deductible: true, created_at: '2026-01-01T00:00:00Z' },
    ];

    const metrics = buildFormattedTransactionMetrics([evCharge], [evCharge], [evVehicle], evCats, []);
    const txRows = buildExportTransactionRows(metrics);
    expect(txRows[0]).toMatchObject({
      Categoria: 'Recarga / Energia',
      'Combustível Padrão do Veículo': 'Elétrico',
      Combustível: 'Elétrico',
      Litros: 40,
      'Valor por Litro': 0.9,
      'Tanque Cheio': 'Sim',
    });

    const vehRows = buildExportVehicleRows(
      [{ nome: 'BYD Dolphin', placa: 'EVX1234', receitas: 500, despesas: 36, saldo: 464, totalMinutes: 240, ganhoPorHora: 125 }],
      [evVehicle],
      metrics,
    );
    expect(vehRows[0]).toMatchObject({
      Veículo: 'BYD Dolphin',
      Combustível: 'Elétrico',
    });
  });
});
