import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AdminSettingsTab } from './admin-settings-tab';
import { DEFAULT_APP_SETTINGS } from '@/lib/appSettings';
import { DEFAULT_LEGAL_SETTINGS } from '@/lib/legal';

describe('AdminSettingsTab Textos legais', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders Textos legais section with Privacy Policy and Terms fields and saves updated text', () => {
    const onSaveLegalSettings = vi.fn();

    render(
      <AdminSettingsTab
        settings={DEFAULT_APP_SETTINGS}
        auditLogs={[]}
        saving={false}
        onSaveSettings={vi.fn()}
        legalSettings={DEFAULT_LEGAL_SETTINGS}
        savingLegal={false}
        onSaveLegalSettings={onSaveLegalSettings}
      />,
    );

    expect(screen.getByText('Textos legais')).toBeTruthy();

    const privacyArea = screen.getByLabelText('Política de Privacidade') as HTMLTextAreaElement;
    const termsArea = screen.getByLabelText('Termos de Uso') as HTMLTextAreaElement;

    fireEvent.change(privacyArea, { target: { value: 'Nova política de privacidade DriveCash.' } });
    fireEvent.change(termsArea, { target: { value: 'Novos termos de uso DriveCash.' } });

    fireEvent.click(screen.getByRole('button', { name: 'Salvar Textos Legais' }));

    expect(onSaveLegalSettings).toHaveBeenCalledTimes(1);
    expect(onSaveLegalSettings).toHaveBeenCalledWith({
      privacy_text: 'Nova política de privacidade DriveCash.',
      terms_text: 'Novos termos de uso DriveCash.',
    });
  });

  it('blocks saving when either legal text field is empty', () => {
    const onSaveLegalSettings = vi.fn();

    render(
      <AdminSettingsTab
        settings={DEFAULT_APP_SETTINGS}
        auditLogs={[]}
        saving={false}
        onSaveSettings={vi.fn()}
        legalSettings={DEFAULT_LEGAL_SETTINGS}
        savingLegal={false}
        onSaveLegalSettings={onSaveLegalSettings}
      />,
    );

    fireEvent.change(screen.getByLabelText('Política de Privacidade'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Textos Legais' }));

    expect(screen.getByText('O texto da Política de Privacidade não pode ficar em branco.')).toBeTruthy();
    expect(onSaveLegalSettings).not.toHaveBeenCalled();
  });
});
