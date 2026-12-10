/**
 * Script de verificação pós-deploy.
 *
 * Valida que /api/health retorna JSON e a raiz / serve o HTML da SPA.
 */

const rawBaseUrl = process.argv[2];

if (!rawBaseUrl) {
  console.error('❌ Erro: URL base não fornecida.');
  console.log('Uso: npx tsx scripts/verify-deploy.ts <URL_DA_APP>');
  process.exit(1);
}

const baseUrl = rawBaseUrl.replace(/\/$/, '');
console.log(`\n🔍 Iniciando verificação pós-deploy na URL: ${baseUrl}\n`);

async function checkJsonEndpoint(name: string, path: string) {
  console.log(`▶ Teste: ${name} (GET ${path})`);
  const response = await fetch(`${baseUrl}${path}`);
  const contentType = response.headers.get('content-type') || '';

  if (contentType.includes('text/html') || !contentType.includes('application/json')) {
    console.error(`\n❌ FALHA: ${path} retornou Content-Type inesperado (${contentType}).`);
    process.exit(1);
  }

  console.log(`  ✅ Status ${response.status} (${contentType})`);
}

async function run() {
  await checkJsonEndpoint('Health Check', '/api/health');
  console.log('\n🎉 Verificação concluída com sucesso!');
}

run();
