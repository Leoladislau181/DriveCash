import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Lancamento } from '@/types';

const capturedPieCharts: Array<{ width?: number; height?: number }> = [];
const capturedPies: Array<{
  dataLength: number;
  cx?: number | string;
  cy?: number | string;
  startAngle?: number;
  endAngle?: number;
  innerRadius?: number;
  outerRadius?: number;
  minAngle?: number;
  paddingAngle?: number;
  isAnimationActive?: boolean | string;
}> = [];

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    PieChart: ({
      width,
      height,
      children,
    }: {
      width?: number;
      height?: number;
      children?: React.ReactNode;
    }) => {
      capturedPieCharts.push({ width, height });
      return (
        <div data-testid="mock-pie-chart" data-width={width} data-height={height}>
          {children}
        </div>
      );
    },
    Pie: (props: {
      data?: unknown[];
      cx?: number | string;
      cy?: number | string;
      startAngle?: number;
      endAngle?: number;
      innerRadius?: number;
      outerRadius?: number;
      minAngle?: number;
      paddingAngle?: number;
      isAnimationActive?: boolean | string;
      children?: React.ReactNode;
    }) => {
      capturedPies.push({
        dataLength: props.data?.length ?? 0,
        cx: props.cx,
        cy: props.cy,
        startAngle: props.startAngle,
        endAngle: props.endAngle,
        innerRadius: props.innerRadius,
        outerRadius: props.outerRadius,
        minAngle: props.minAngle,
        paddingAngle: props.paddingAngle,
        isAnimationActive: props.isAnimationActive,
      });
      return <div data-testid="mock-pie">{props.children}</div>;
    },
    Cell: () => null,
    Tooltip: () => null,
  };
});

import { ReportCategoriesTab } from './report-categories-tab';

function makeEntry(overrides: Partial<Lancamento>): Lancamento {
  return {
    id: overrides.id || 'l1',
    user_id: 'u1',
    categoria_id: overrides.categoria_id ?? 'c1',
    tipo: overrides.tipo || 'receita',
    valor: overrides.valor ?? 100,
    observacao: overrides.observacao ?? 'Corrida',
    data: overrides.data || '2026-05-10',
    created_at: '2026-05-10T10:00:00Z',
    ...overrides,
  };
}

describe('ReportCategoriesTab', () => {
  afterEach(() => {
    cleanup();
    capturedPieCharts.length = 0;
    capturedPies.length = 0;
  });

  it('renders fixed 176x176 donut charts with animation disabled, 12-o-clock start, and minAngle for multi-slice breakdowns', () => {
    const entries: Lancamento[] = [
      makeEntry({
        id: 'r1',
        tipo: 'receita',
        valor: 300,
        categoria_id: 'uber',
        categorias: { id: 'uber', user_id: 'u1', nome: 'Uber', tipo: 'receita', created_at: '2026-01-01T00:00:00Z' },
      }),
      makeEntry({
        id: 'r2',
        tipo: 'receita',
        valor: 200,
        categoria_id: '99',
        categorias: { id: '99', user_id: 'u1', nome: '99', tipo: 'receita', created_at: '2026-01-01T00:00:00Z' },
      }),
      makeEntry({
        id: 'd1',
        tipo: 'despesa',
        valor: 240,
        categoria_id: 'comb',
        categorias: { id: 'comb', user_id: 'u1', nome: 'Combustível', tipo: 'despesa', created_at: '2026-01-01T00:00:00Z' },
      }),
    ];

    render(<ReportCategoriesTab filteredLancamentos={entries} periodLabel="Maio de 2026" />);

    expect(capturedPieCharts).toEqual([
      { width: 176, height: 176 },
      { width: 176, height: 176 },
    ]);

    expect(capturedPies).toHaveLength(2);
    // Multi-slice revenue donut
    expect(capturedPies[0]).toEqual({
      dataLength: 2,
      cx: 88,
      cy: 88,
      startAngle: 90,
      endAngle: -270,
      innerRadius: 54,
      outerRadius: 78,
      minAngle: 3,
      paddingAngle: 2,
      isAnimationActive: false,
    });
    // Single-slice expense donut closes full 360 circle without gaps
    expect(capturedPies[1]).toEqual({
      dataLength: 1,
      cx: 88,
      cy: 88,
      startAngle: 90,
      endAngle: -270,
      innerRadius: 54,
      outerRadius: 78,
      minAngle: 0,
      paddingAngle: 0,
      isAnimationActive: false,
    });
  });

  it('opens drill-down modal when clicking a category item and renders empty state when there are no entries', () => {
    const entries: Lancamento[] = [
      makeEntry({
        id: 'r1',
        tipo: 'receita',
        valor: 300,
        observacao: 'Corridas centro',
        categoria_id: 'uber',
        categorias: { id: 'uber', user_id: 'u1', nome: 'Uber', tipo: 'receita', created_at: '2026-01-01T00:00:00Z' },
      }),
    ];

    render(<ReportCategoriesTab filteredLancamentos={entries} periodLabel="Maio de 2026" />);

    expect(screen.getByText('Nenhuma despesa no período.')).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: /Uber/i })[0]);
    expect(screen.getByText('Corridas centro')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(screen.queryByText('Corridas centro')).toBeNull();
  });
});
