import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WelcomeWizard } from './welcome-wizard';
import { Categoria, User, Vehicle } from '@/types';

const mockUpdateDoc = vi.fn(async (..._args: unknown[]) => undefined);
const mockAddDoc = vi.fn(async (..._args: unknown[]) => ({ id: 'doc_1' }));

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: {},
  handleFirestoreError: vi.fn((err: unknown) => {
    throw err;
  }),
  OperationType: { GET: 'GET', WRITE: 'WRITE', LIST: 'LIST', CREATE: 'CREATE', UPDATE: 'UPDATE', DELETE: 'DELETE' },
  stripUndefined: (v: unknown) => v,
}));

vi.mock('firebase/firestore', () => ({
  addDoc: (...args: unknown[]) => mockAddDoc(...args),
  collection: (_db: unknown, col: string) => ({ col }),
  doc: (_db: unknown, col: string, id: string) => ({ col, id }),
  serverTimestamp: () => 'SERVER_TS',
  updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
}));

beforeEach(() => {
  mockUpdateDoc.mockClear();
  mockAddDoc.mockClear();
});

afterEach(() => {
  cleanup();
});

const googleUser: User = {
  id: 'u1',
  email: 'joao@gmail.com',
  nome: 'João Silva',
  referral_code: 'JOAO123',
};

const emptyVehicles: Vehicle[] = [];
const defaultCategorias: Categoria[] = [
  {
    id: 'cat_default',
    user_id: 'u1',
    nome: 'Combustível',
    tipo: 'despesa',
    is_system_default: true,
    created_at: '2026-01-01T00:00:00Z',
  },
];

describe('WelcomeWizard sequential 3-step modal flow', () => {
  it('walks sequentially through Step 1 (pre-filled name + phone with DDD), Step 2 (vehicle), and Step 3 (category modal) before completing to home', async () => {
    const refetch = vi.fn(async () => undefined);
    const onUserUpdate = vi.fn();
    const onComplete = vi.fn();

    render(
      <WelcomeWizard
        user={googleUser}
        vehicles={emptyVehicles}
        categorias={defaultCategorias}
        refetch={refetch}
        onUserUpdate={onUserUpdate}
        isOpen={true}
        onComplete={onComplete}
      />,
    );

    // Step 1: Pre-filled name + phone with DDD validation
    expect(screen.getByText('Passo 1 de 3')).toBeTruthy();
    const nomeInput = screen.getByLabelText('Como gostaria de ser chamado') as HTMLInputElement;
    expect(nomeInput.value).toBe('João Silva');
    fireEvent.change(nomeInput, { target: { value: 'João Motorista' } });

    const phoneInput = screen.getByLabelText('Telefone / WhatsApp (com DDD)') as HTMLInputElement;
    fireEvent.change(phoneInput, { target: { value: '11987' } });
    expect(phoneInput.value).toBe('(11) 987');

    // Invalid phone should show error and stay on Step 1
    fireEvent.submit(phoneInput.closest('form')!);
    expect(screen.getByText('Informe um telefone válido com DDD (10 ou 11 dígitos).')).toBeTruthy();
    expect(mockUpdateDoc).not.toHaveBeenCalled();

    // Valid phone with DDD
    fireEvent.change(phoneInput, { target: { value: '11987654321' } });
    expect(phoneInput.value).toBe('(11) 98765-4321');
    fireEvent.click(screen.getByRole('button', { name: /Confirmar e Continuar/i }));

    await waitFor(() => {
      expect(mockUpdateDoc).toHaveBeenCalledWith(
        { col: 'profiles', id: 'u1' },
        {
          nome: 'João Motorista',
          telefone: '(11) 98765-4321',
          updatedAt: 'SERVER_TS',
        },
      );
      expect(onUserUpdate).toHaveBeenCalledWith({
        nome: 'João Motorista',
        telefone: '(11) 98765-4321',
      });
      expect(screen.getByText('Passo 2 de 3')).toBeTruthy();
    });

    // Step 2: Vehicle creation
    const vehicleInput = screen.getByPlaceholderText('Ex: Fiat Cronos 1.3') as HTMLInputElement;
    fireEvent.change(vehicleInput, { target: { value: 'Onix Plus' } });
    fireEvent.click(screen.getByRole('button', { name: /Cadastrar Veículo/i }));

    await waitFor(() => {
      expect(mockAddDoc).toHaveBeenCalledWith(
        { col: 'vehicles' },
        expect.objectContaining({
          user_id: 'u1',
          name: 'Onix Plus',
          status: 'active',
        }),
      );
      expect(screen.getByText('Passo 3 de 3')).toBeTruthy();
    });

    // Step 3: Category creation modal
    const categoryInput = screen.getByLabelText('Nome da Categoria') as HTMLInputElement;
    fireEvent.change(categoryInput, { target: { value: 'Uber' } });
    fireEvent.click(screen.getByRole('button', { name: 'Receita' }));
    fireEvent.click(screen.getByRole('button', { name: /Criar Categoria e Ir para Início/i }));

    await waitFor(() => {
      expect(mockAddDoc).toHaveBeenCalledWith(
        { col: 'categorias' },
        expect.objectContaining({
          user_id: 'u1',
          nome: 'Uber',
          tipo: 'receita',
          is_system_default: false,
        }),
      );
      expect(onComplete).toHaveBeenCalledTimes(1);
    });
  });

  it('allows skipping Step 2 and Step 3 cleanly to go straight to Home', async () => {
    const onComplete = vi.fn();
    const userWithPhone: User = {
      ...googleUser,
      telefone: '(11) 98765-4321',
    };

    render(
      <WelcomeWizard
        user={userWithPhone}
        vehicles={emptyVehicles}
        categorias={defaultCategorias}
        refetch={vi.fn()}
        isOpen={true}
        onComplete={onComplete}
      />,
    );

    expect(screen.getByText('Passo 2 de 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /pular passo/i }));

    expect(screen.getByText('Passo 3 de 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Pular e ir para a tela inicial/i }));

    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('offers Uber, 99, and Indrive suggestions on Step 3 and fills name + receita on click', async () => {
    const onComplete = vi.fn();
    const readyUser: User = {
      ...googleUser,
      telefone: '(11) 98765-4321',
    };
    const existingVehicles: Vehicle[] = [
      {
        id: 'v1',
        user_id: 'u1',
        name: 'Onix',
        plate: 'ABC-1234',
        type: 'own',
        status: 'active',
        initial_odometer: 10000,
        created_at: '2026-01-01T00:00:00Z',
      },
    ];

    render(
      <WelcomeWizard
        user={readyUser}
        vehicles={existingVehicles}
        categorias={defaultCategorias}
        refetch={vi.fn()}
        isOpen={true}
        onComplete={onComplete}
      />,
    );

    expect(screen.getByText('Passo 3 de 3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Uber' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '99' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Indrive' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '99' }));
    const categoryInput = screen.getByLabelText('Nome da Categoria') as HTMLInputElement;
    expect(categoryInput.value).toBe('99');

    fireEvent.click(screen.getByRole('button', { name: /Criar Categoria e Ir para Início/i }));

    await waitFor(() => {
      expect(mockAddDoc).toHaveBeenCalledWith(
        { col: 'categorias' },
        expect.objectContaining({
          user_id: 'u1',
          nome: '99',
          tipo: 'receita',
          is_system_default: false,
        }),
      );
      expect(onComplete).toHaveBeenCalledTimes(1);
    });
  });
});
