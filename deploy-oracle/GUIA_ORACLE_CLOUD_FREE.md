# Guia Completo — WhatsApp 24/7 Grátis na Oracle Cloud (Always Free)

Este guia coloca a **Evolution API v2 + PostgreSQL + Redis + HTTPS automático (Caddy)** rodando **24 horas por dia, 7 dias por semana, a custo R\$ 0/mês** na Oracle Cloud Always Free.

---

## Passo 1 — Criar a VM Gratuita na Oracle Cloud
1. Acesse [cloud.oracle.com](https://cloud.oracle.com) e crie sua conta gratuita (*Always Free*).
2. No menu lateral: **Compute → Instances → Create Instance**.
3. Configure:
   - **Name:** `transcunha-whatsapp`
   - **Image:** **Ubuntu 24.04 Minimal** ou **Ubuntu 22.04**
   - **Shape:** clique em *Change Shape* → **Ampere (ARM)** → `VM.Standard.A1.Flex` (Always Free: **2 OCPUs + 12 GB RAM** é mais do que suficiente — sobra recurso para outros projetos).
     *(Se a região estiver temporariamente sem capacidade ARM, tente outra zona de disponibilidade ou use `VM.Standard.E2.1.Micro` AMD com 2 GB de swap.)*
   - **SSH Keys:** clique em **Save Private Key** (você vai usar para acessar a VM via SSH).
4. Clique em **Create** e anote o **Public IP Address** gerado (ex.: `129.148.45.10`).

---

## Passo 2 — Liberar portas 80 e 443 na Oracle Cloud (Security List)
1. Na página da instância criada, clique na **Subnet** (em *Primary VNIC*).
2. Clique em **Default Security List** → **Add Ingress Rules**.
3. Adicione **2 regras**:
   - **Regra 1 (HTTP / renovação SSL):** Source CIDR `0.0.0.0/0`, IP Protocol `TCP`, Destination Port Range `80`.
   - **Regra 2 (HTTPS):** Source CIDR `0.0.0.0/0`, IP Protocol `TCP`, Destination Port Range `443`.
4. Salve as regras.

---

## Passo 3 — Instalar e Subir o WhatsApp na VM (1 comando)
1. Conecte na VM via SSH pelo PowerShell:
   ```powershell
   ssh -i caminho\da\chave.key ubuntu@SEU_IP_PUBLICO
   ```
2. Baixe os arquivos de deploy (ou copie a pasta `deploy-oracle/` deste repositório):
   ```bash
   git clone https://github.com/dllogtransporte15-del/Transcunha.git
   cd Transcunha/deploy-oracle
   chmod +x setup-oracle.sh
   ./setup-oracle.sh
   ```
3. O script pergunta:
   - **Domínio HTTPS:** basta apertar **Enter** para usar o domínio gratuito automático `wa.<SEU_IP>.sslip.io` (com SSL Let's Encrypt grátis), ou informar um subdomínio seu (ex.: `wa.transcunha.com.br` apontado via registro `A` para o IP da VM).
   - **URL do site Transcunha na Vercel:** informe ex. `https://transcunha.vercel.app` para já ativar o Webhook em tempo real!
4. Ao final, o script imprime:
   - `EVOLUTION_API_URL` (ex.: `https://wa.129.148.45.10.sslip.io`)
   - `AUTHENTICATION_API_KEY`
   - `WA_WEBHOOK_SECRET`

---

## Passo 4 — Configurar na Vercel e Conectar o WhatsApp no Transcunha
1. No painel da **Vercel** (Settings → Environment Variables), adicione:
   - `EVOLUTION_API_URL` = `https://wa.SEU_IP.sslip.io`
   - `EVOLUTION_API_KEY` = *(chave exibida pelo script)*
   - `WA_WEBHOOK_SECRET` = *(segredo exibido pelo script)*
   - `SUPABASE_SERVICE_ROLE_KEY` = *(opcional, recomendada para o webhook atualizar status em tempo real)*
2. No **Transcunha**, abra **Canal WhatsApp** ou **Mensageiro**:
   - Clique em **Servidor / Gateway** (caso ainda não tenha feito redeploy na Vercel) e informe a URL `https://wa.SEU_IP.sslip.io` + a `API Key`.
   - Clique em **Testar Conexão** → deve retornar **Online (v2.2.3)**.
   - Clique em **Conectar via QR Code** (ou digite qualquer número com DDD no **Código de Pareamento**).
   - Escaneie no celular em **Aparelhos Conectados** → pronto! A sessão fica salva no PostgreSQL + Redis da Oracle Cloud e **permanece conectada 24/7**.
