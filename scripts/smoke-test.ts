/**
 * Smoke Test Script
 *
 * Valida o endpoint /api/health e o carregamento da aplicação SPA.
 *
 * Uso:
 * npm run smoke-test -- http://localhost:3000
 */

const rawBaseUrl = process.argv[2];

if (!rawBaseUrl) {
  console.error('❌ Erro: URL base não fornecida.');
  console.log('Uso: npm run smoke-test -- <URL_DA_API>');
  process.exit(1);
}

const baseUrl = rawBaseUrl.replace(/\/$/, '');
console.log(`\n💨 Iniciando Smoke Test na URL: ${baseUrl}\n`);

async function testEndpoint(name: string, path: string, expectedStatus: number, expectedType: string) {
  console.log(`▶ Testando: ${name} (GET ${path})`);

  try {
    const response = await fetch(`${baseUrl}${path}`);
    const contentType = response.headers.get('content-type') || '';

    console.log(`  Status recebido: ${response.status} (Esperado: ${expectedStatus})`);
    console.log(`  Content-Type: ${contentType}`);

    if (response.status !== expectedStatus) {
      console.error(`\n❌ FALHA: Status HTTP incorreto. Esperado ${expectedStatus}, recebido ${response.status}.`);
      process.exit(1);
    }

    if (!contentType.includes(expectedType)) {
      console.error(`\n❌ FALHA: Content-Type inválido. Esperado ${expectedType}, recebido ${contentType}.`);
      process.exit(1);
    }

    console.log(`  ✅ Passou!\n`);
  } catch (error: any) {
    console.error(`\n❌ Erro de rede ao acessar ${path}:`, error.message);
    process.exit(1);
  }
}

async function run() {
  await testEndpoint('Health Check', '/api/health', 200, 'application/json');
  await testEndpoint('Frontend SPA', '/', 200, 'text/html');
  console.log('🎉 Smoke test concluído com sucesso!');
}

run();
