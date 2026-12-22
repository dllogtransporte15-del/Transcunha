#!/usr/bin/env bash
set -euo pipefail

echo "==============================================================="
echo "  Transcunha Logística — Setup Evolution API v2 (Oracle Cloud)"
echo "==============================================================="

# 1. Instalar Docker & Docker Compose se ainda não instalados
if ! command -v docker >/dev/null 2>&1; then
  echo "[1/5] Instalando Docker..."
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
else
  echo "[1/5] Docker já instalado."
fi

# 2. Liberar portas 80 e 443 no firewall da VM Ubuntu da Oracle Cloud
echo "[2/5] Liberando portas 80 e 443 no iptables/firewall..."
sudo iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
if command -v netfilter-persistent >/dev/null 2>&1; then
  sudo netfilter-persistent save || true
elif [ -d /etc/iptables ]; then
  sudo sh -c 'iptables-save > /etc/iptables/rules.v4' || true
fi

# 3. Gerar .env automaticamente se ainda não existir
if [ ! -f .env ]; then
  echo "[3/5] Criando arquivo .env..."
  PUBLIC_IP=$(curl -4 -s https://ifconfig.me || echo "SEU_IP")
  DEFAULT_DOMAIN="wa.${PUBLIC_IP}.sslip.io"
  API_KEY=$(openssl rand -hex 24)
  PG_PASS=$(openssl rand -hex 16)
  WEBHOOK_SECRET=$(openssl rand -hex 16)

  read -r -p "Domínio HTTPS [${DEFAULT_DOMAIN}]: " INPUT_DOMAIN
  EVOLUTION_DOMAIN="${INPUT_DOMAIN:-$DEFAULT_DOMAIN}"

  read -r -p "URL do site Transcunha na Vercel (ex: https://transcunha.vercel.app) [Enter p/ configurar depois]: " SITE_URL
  SITE_URL="${SITE_URL%/}"
  if [ -n "$SITE_URL" ]; then
    WEBHOOK_URL="${SITE_URL}/api/whatsapp/webhook?secret=${WEBHOOK_SECRET}"
    WEBHOOK_ENABLED="true"
  else
    WEBHOOK_URL=""
    WEBHOOK_ENABLED="false"
  fi

  cat > .env <<EOF
EVOLUTION_DOMAIN=${EVOLUTION_DOMAIN}
EVOLUTION_IMAGE=atendai/evolution-api:v2.2.3
AUTHENTICATION_API_KEY=${API_KEY}
POSTGRES_USER=evolution
POSTGRES_PASSWORD=${PG_PASS}
POSTGRES_DB=evolution
WEBHOOK_GLOBAL_ENABLED=${WEBHOOK_ENABLED}
TRANSCUNHA_WEBHOOK_URL=${WEBHOOK_URL}
WEBHOOK_SECRET=${WEBHOOK_SECRET}
EOF
  echo ".env criado com sucesso!"
else
  echo "[3/5] Arquivo .env já existe — mantendo configurações atuais."
fi

# 4. Baixar imagens e subir containers
echo "[4/5] Subindo Evolution API + PostgreSQL + Redis + Caddy SSL..."
sudo docker compose pull
sudo docker compose up -d

# 5. Resumo final para colar no Transcunha e na Vercel
echo ""
echo "[5/5] Stack iniciado! Confira os dados abaixo para configurar no Transcunha:"
echo "---------------------------------------------------------------"
grep -E '^(EVOLUTION_DOMAIN|AUTHENTICATION_API_KEY|WEBHOOK_SECRET|TRANSCUNHA_WEBHOOK_URL)=' .env
echo "---------------------------------------------------------------"
echo "Teste de saúde (aguarde ~20s para emitir o SSL):"
DOMAIN_VAL=$(grep '^EVOLUTION_DOMAIN=' .env | cut -d= -f2)
echo "  curl https://${DOMAIN_VAL}/"
echo ""
echo "Variáveis recomendadas na Vercel (Settings -> Environment Variables):"
echo "  EVOLUTION_API_URL = https://${DOMAIN_VAL}"
echo "  EVOLUTION_API_KEY = $(grep '^AUTHENTICATION_API_KEY=' .env | cut -d= -f2)"
echo "  WA_WEBHOOK_SECRET = $(grep '^WEBHOOK_SECRET=' .env | cut -d= -f2 || true)"
echo "==============================================================="
