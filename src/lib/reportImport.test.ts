import { describe, expect, it } from 'vitest';
import {
  parseFlexibleNumber,
  parseFuelType,
  parseImportDate,
  planReportImport,
} from './reportImport';
import { Categoria, Vehicle } from '@/types';

function makeIdSeq() {
  let n = 0;
  return () => `gen-${++n}`;
}

describe('reportImport', () => {
  it('parses Brazilian and international numbers accurately', () => {
    expect(parseFlexibleNumber('R$ 1.250,75')).toBe(1250.75);
    expect(parseFlexibleNumber('120.500 km')).toBe(120500);
    expect(parseFlexibleNumber('R$ 5,899/L', { allowThreeDigitDecimal: true })).toBe(5.899);
    expect(parseFlexibleNumber('5.899', { allowThreeDigitDecimal: true })).toBe(5.899);
    expect(parseFlexibleNumber('45.50')).toBe(45.5);
    expect(parseFlexibleNumber('-')).toBeNull();
  });

  it('parses BR, ISO, and Excel serial dates', () => {
    expect(parseImportDate('05/04/2026')).toBe('2026-04-05');
    expect(parseImportDate('2026-04-05')).toBe('2026-04-05');
    expect(parseImportDate(46117)).toBe('2026-04-05');
  });

  it('auto-creates missing categories and vehicles without duplicating across rows', () => {
    const existingCategorias: Categoria[] = [
      { id: 'cat-uber', user_id: 'u1', nome: 'Uber', tipo: 'receita', created_at: '2026-01-01T00:00:00Z' },
    ];
    const existingVehicles: Vehicle[] = [];

    const rows = [
      {
        Data: '01/05/2026',
        Tipo: 'Receita',
        Categoria: 'Uber',
        Valor: 'R$ 220,50',
        Veículo: 'Onix Plus',
        Placa: 'abc1d23',
        Odômetro: '45.180',
        'KM Rodados': '180',
        Descrição: 'Turno manhã',
      },
      {
        Data: '02/05/2026',
        Tipo: 'Receita',
        Categoria: '99Pop',
        Valor: 150,
        Veículo: 'Onix Plus',
        Placa: '-',
        Odômetro: '45.320',
        'KM Rodados': '140',
        Descrição: 'Turno tarde',
      },
      {
        Data: '02/05/2026',
        Tipo: 'Despesa',
        Categoria: 'Combustível',
        Valor: 'R$ 240,00',
        Veículo: 'Onix Plus',
        Placa: 'ABC-1D23',
        KM: '45.320',
        Combustível: 'Gasolina',
        'Valor por Litro': 'R$ 6,00',
        'Tanque Cheio': 'tank full',
        Descrição: 'Posto Shell',
      },
      {
        Data: '03/05/2026',
        Tipo: 'Uso Pessoal',
        Categoria: '-',
        Valor: '35,00',
        Veículo: 'HB20',
        Placa: '-',
        KM: '12.050',
        'KM Rodados': '50',
      },
    ];

    const plan = planReportImport(rows, {
      userId: 'u1',
      existingCategorias,
      existingVehicles,
      generateId: makeIdSeq(),
    });

    expect(plan.skippedRows).toBe(0);
    // Only 99Pop (receita), Combustível (despesa), and Uso Pessoal (pessoal) should be created; Uber is reused
    expect(plan.newCategorias.map((c) => `${c.tipo}:${c.nome}`)).toEqual([
      'receita:99Pop',
      'despesa:Combustível',
      'pessoal:Uso Pessoal',
    ]);

    // Onix Plus deduplicated despite missing plate on row 2 and hyphenated plate on row 3; HB20 separate
    expect(plan.newVehicles).toHaveLength(2);
    const onix = plan.newVehicles.find((v) => v.name === 'Onix Plus')!;
    const hb20 = plan.newVehicles.find((v) => v.name === 'HB20')!;
    expect(onix.plate).toBe('ABC1D23');
    expect(onix.initial_odometer).toBe(45000); // 45180 - 180
    expect(onix.fuel_type).toBe('gasolina');
    expect(hb20.plate).toBe('SEM-PLACA');
    expect(hb20.initial_odometer).toBe(12000); // 12050 - 50

    // Verify fields placed in their exact destinations
    expect(plan.lancamentos[0].categoria_id).toBe('cat-uber');
    expect(plan.lancamentos[0].vehicle_id).toBe(onix.id);
    expect(plan.lancamentos[0].odometro_receita).toBe(45180);
    expect(plan.lancamentos[0].odometer).toBeUndefined();
    expect(plan.lancamentos[0].km_rodados).toBe(180);

    const fuelEntry = plan.lancamentos[2];
    expect(fuelEntry.odometer).toBe(45320);
    expect(fuelEntry.odometro_receita).toBeUndefined();
    expect(fuelEntry.fuel_type).toBe('gasolina');
    expect(fuelEntry.fuel_price_per_liter).toBe(6);
    expect(fuelEntry.fuel_liters).toBe(40);
    expect(fuelEntry.is_full_tank).toBe(true);

    const personalEntry = plan.lancamentos[3];
    expect(personalEntry.tipo).toBe('pessoal');
    expect(personalEntry.vehicle_id).toBe(hb20.id);
    expect(personalEntry.odometer).toBe(12050);
    expect(personalEntry.km_rodados).toBe(50);
  });

  it('ignores dash placeholders so it never creates fake "-" vehicles and remaps group IDs cleanly', () => {
    const plan = planReportImport(
      [
        { Data: '10/05/2026', Tipo: 'Receita', Categoria: 'Uber', Valor: '100', Veículo: '-', Placa: '-', Grupo: 'old-g1' },
        { Data: '10/05/2026', Tipo: 'Receita', Categoria: '99Pop', Valor: '80', Veículo: '-', Placa: '-', Grupo: 'old-g1' },
        { Data: 'invalid', Tipo: 'Receita', Categoria: 'Uber', Valor: '50' },
      ],
      {
        userId: 'u1',
        existingCategorias: [],
        existingVehicles: [],
        generateId: makeIdSeq(),
      },
    );

    expect(plan.skippedRows).toBe(1);
    expect(plan.newVehicles).toHaveLength(0);
    expect(plan.lancamentos[0].vehicle_id).toBeUndefined();
    expect(plan.lancamentos[0].group_id).toBeDefined();
    expect(plan.lancamentos[0].group_id).not.toBe('old-g1');
    expect(plan.lancamentos[0].group_id).toBe(plan.lancamentos[1].group_id);
  });

  it('uses optional vehicle summary sheet metadata when creating a vehicle', () => {
    const plan = planReportImport(
      [{ Data: '10/05/2026', Tipo: 'Despesa', Categoria: 'Aluguel', Valor: '600', Veículo: 'Argo' }],
      {
        userId: 'u1',
        existingCategorias: [],
        existingVehicles: [],
        vehicleSheetRows: [{ Veículo: 'Argo', Placa: 'XYZ9K88', Tipo: 'Alugado', 'Odômetro Inicial': '30.000' }],
        generateId: makeIdSeq(),
      },
    );

    expect(plan.newVehicles).toHaveLength(1);
    expect(plan.newVehicles[0]).toMatchObject({
      name: 'Argo',
      plate: 'XYZ9K88',
      type: 'rented',
      initial_odometer: 30000,
    });
  });

  it('parses electric vehicle metadata, kWh/km/kWh values, and free or paid charging rows', () => {
    expect(parseFuelType('Elétrico')).toBe('eletrico');
    expect(parseFuelType('ev')).toBe('eletrico');
    expect(parseFlexibleNumber('35,5 kWh')).toBe(35.5);
    expect(parseFlexibleNumber('6,5 km/kWh')).toBe(6.5);

    const plan = planReportImport(
      [
        {
          Data: '12/05/2026',
          Tipo: 'Despesa',
          Categoria: 'Recarga / Energia',
          Valor: 'R$ 36,00',
          Veículo: 'BYD Dolphin',
          Placa: 'EVD1A23',
          KM: '12.400',
          Combustível: 'Elétrico',
          Energia: '40 kWh',
          Tarifa: 'R$ 0,90/kWh',
          'Carga Completa': 'sim',
        },
        {
          Data: '13/05/2026',
          Tipo: 'Despesa',
          Categoria: 'Recarga / Energia',
          Valor: '0',
          Veículo: 'BYD Dolphin',
          Placa: 'EVD1A23',
          KM: '12.660',
          Combustível: 'Elétrico',
          kWh: '25',
        },
      ],
      {
        userId: 'u1',
        existingCategorias: [],
        existingVehicles: [],
        vehicleSheetRows: [
          {
            Veículo: 'BYD Dolphin',
            Placa: 'EVD1A23',
            Combustível: 'Elétrico',
            'Tarifa Residencial': 'R$ 0,92/kWh',
            'Odômetro Inicial': '12.000',
          },
        ],
        generateId: makeIdSeq(),
      },
    );

    expect(plan.skippedRows).toBe(0);
    expect(plan.newVehicles).toHaveLength(1);
    expect(plan.newVehicles[0]).toMatchObject({
      name: 'BYD Dolphin',
      plate: 'EVD1A23',
      fuel_type: 'eletrico',
      home_energy_rate: 0.92,
      initial_odometer: 12000,
    });

    expect(plan.lancamentos[0]).toMatchObject({
      valor: 36,
      fuel_type: 'eletrico',
      fuel_liters: 40,
      fuel_price_per_liter: 0.9,
      is_full_tank: true,
    });

    expect(plan.lancamentos[1]).toMatchObject({
      valor: 0,
      fuel_type: 'eletrico',
      fuel_liters: 25,
    });
    expect(plan.lancamentos[1].fuel_price_per_liter).toBeUndefined();
  });
});
