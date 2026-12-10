# DriveCash

Sistema completo para gestão financeira e controle de veículos, desenvolvido para motoristas de aplicativo e uso pessoal. Permite o acompanhamento detalhado de receitas, despesas, abastecimentos, turnos, manutenções preventivas e metas de ganhos, com dashboards interativos, suporte PWA e exportação de relatórios em PDF, Excel e CSV.

## Funcionalidades Principais

- **Dashboard em Tempo Real:** Visão consolidada de saldo, receitas, despesas, médias diárias e gráficos interativos.
- **Lançamentos & Abastecimentos:** Controle de entradas e saídas por categoria, veículo, forma de pagamento e preenchimento automático de combustível por odômetro.
- **Turnos de Trabalho:** Registro de jornada e cálculo automático de ganho por hora e por quilômetro.
- **Veículos e Manutenções:** Gestão de frota própria ou alugada, com alertas preventivos por quilometragem.
- **Calculadora de Ganhos:** Simulação e acompanhamento de metas diárias, semanais e mensais.
- **Relatórios Avançados:** Exportação e importação em PDF, XLSX e CSV.
- **Programa de Indicações & Premium:** Sistema de convites com bônus de dias Premium e envio de comprovantes.
- **Suporte em Tempo Real & Painel Admin:** Central de chamados com mensagens instantâneas e administração de usuários/planos.

## Arquitetura & Stack

- **Frontend:** React 19, Vite 6, TypeScript, Tailwind CSS 4, Recharts, Lucide React e Motion.
- **Backend / Servidor:** Express (`server.ts`) servindo a SPA em produção e endpoint `/api/health` (compatível com serverless na Vercel via `api/health.ts` + `vercel.json`).
- **Autenticação & Banco de Dados:** Firebase Authentication (Login com Google) e Cloud Firestore com regras de segurança declarativas em `firestore.rules`.

## Coleções do Firestore

- `profiles`: Perfis de usuário, preferências de módulos, papel (`role`), status e assinatura Premium.
- `referral_codes` e `referrals`: Códigos de indicação e controle de recompensas em dias Premium.
- `payment_receipts`: Comprovantes de pagamento para validação administrativa.
- `categorias`: Categorias personalizadas de receitas e despesas.
- `vehicles`: Cadastro de veículos próprios ou alugados.
- `manutencoes`: Planos e alertas de manutenção preventiva.
- `work_shifts`: Turnos de trabalho e produtividade.
- `lancamentos`: Receitas, despesas e abastecimentos.
- `calculator_goals`: Metas configuradas na calculadora de ganhos.
- `support_tickets` e subcoleção `messages`: Chamados de suporte em tempo real.

## Como Rodar Localmente

1. **Instale as dependências:**
   ```bash
   npm install
   ```
2. **Configure o Firebase:**
   - Verifique se `firebase-applet-config.json` está na raiz com a configuração pública do seu projeto Firebase (Web App + `firestoreDatabaseId`).
   - Implante as regras de segurança do Firestore (`firestore.rules`) no seu projeto Firebase.
   - Copie `.env.example` para `.env` caso queira definir variáveis opcionais (`APP_URL` / `PORT`).
3. **Inicie o servidor de desenvolvimento:**
   ```bash
   npm run dev
   ```
4. Acesse `http://localhost:3000`.

> **Importante para publicação em domínio próprio (Vercel, Firebase Hosting, etc.):**  
> Adicione o domínio publicado em **Firebase Console → Authentication → Settings → Authorized domains** para que o login com Google funcione em produção.

## Scripts Disponíveis

| Script | Descrição |
| --- | --- |
| `npm run dev` | Inicia o servidor Express + Vite em modo de desenvolvimento (`http://localhost:3000`) |
| `npm run build` | Gera o bundle otimizado de produção em `dist/` |
| `npm start` | Inicia o servidor em produção (`tsx server.ts`) |
| `npm run lint` | Executa a checagem de tipos TypeScript (`tsc --noEmit`) |
| `npm run lint:rules` | Valida as regras de segurança em `firestore.rules` com ESLint |
| `npm test` | Executa a suíte de testes unitários e de regras com Vitest |
| `npm run smoke-test -- <URL>` | Valida `/api/health` e carregamento da SPA |
| `npm run verify-deploy -- <URL>` | Verifica o endpoint JSON de saúde após deploy |

## Publicação (Deploy)

### Vercel
O arquivo `vercel.json` já está configurado com build Vite (`dist/`), cabeçalhos de cache para PWA, roteamento das funções em `api/` (`/api/health`) e fallback da SPA para `index.html`:
1. Conecte o repositório na Vercel (Framework Preset: **Vite**).
2. Mantenha `Build Command: npm run build` e `Output Directory: dist` (nenhuma variável de ambiente secreta é necessária para o build).
3. Após o deploy, adicione a URL gerada (ex.: `seu-projeto.vercel.app` e domínio customizado, se houver) em **Firebase Console → Authentication → Settings → Authorized domains**.
4. Opcionalmente, valide o deploy executando:
   ```bash
   npm run verify-deploy -- https://seu-projeto.vercel.app
   ```

### Servidor Node (Render, Railway, VPS, Cloud Run)
```bash
npm ci
npm run build
NODE_ENV=production npm start
```
