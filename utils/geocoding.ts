/**
 * Utility to geocode address strings using a resilient multi-tier strategy:
 * 1. Pre-populated offline database for Brazilian logistics hubs & cities (0ms, 100% reliable)
 * 2. LocalStorage persistent cache (0ms)
 * 3. In-flight Promise deduplication (prevents duplicate parallel requests)
 * 4. Photon OpenStreetMap Geocoding API (Fast, CORS-friendly, no restrictive 1 req/sec ban)
 * 5. OpenStreetMap Nominatim API (Fallback)
 */

export interface GeocodeResult {
  lat: number;
  lng: number;
  label?: string;
}

// Normaliza texto de cidade para chave de cache/busca (remove acentos, pontuação e espaços extras)
export function normalizeCityKey(query: string): string {
  if (!query) return '';
  return query
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // remove acentos
    .replace(/[\-\/,]/g, ' ')       // substitui hífens, barras e vírgulas por espaço
    .replace(/\s+/g, ' ')          // unifica múltiplos espaços
    .trim();
}

/**
 * Base de dados local com centenas de cidades e polos logísticos brasileiros.
 * Garante funcionamento instantâneo e offline para as rotas mais comuns.
 */
const OFFLINE_CITIES: Record<string, { lat: number; lng: number; label: string }> = {
  // Triângulo Mineiro & Alto Paranaíba & MG
  'uberaba mg': { lat: -19.7483, lng: -47.9319, label: 'Uberaba, MG, Brasil' },
  'sacramento mg': { lat: -19.8653, lng: -47.4403, label: 'Sacramento, MG, Brasil' },
  'uberlandia mg': { lat: -18.9186, lng: -48.2772, label: 'Uberlândia, MG, Brasil' },
  'araguari mg': { lat: -18.6472, lng: -48.1872, label: 'Araguari, MG, Brasil' },
  'araxa mg': { lat: -19.5933, lng: -46.9406, label: 'Araxá, MG, Brasil' },
  'patos de minas mg': { lat: -18.5789, lng: -46.5181, label: 'Patos de Minas, MG, Brasil' },
  'patrocinio mg': { lat: -18.9433, lng: -46.9944, label: 'Patrocínio, MG, Brasil' },
  'guarda mor mg': { lat: -17.7769, lng: -47.1042, label: 'Guarda-Mor, MG, Brasil' },
  'passos mg': { lat: -20.7230, lng: -46.6110, label: 'Passos, MG, Brasil' },
  'iturama mg': { lat: -19.7286, lng: -50.1956, label: 'Iturama, MG, Brasil' },
  'frutal mg': { lat: -20.0247, lng: -48.9406, label: 'Frutal, MG, Brasil' },
  'unai mg': { lat: -16.3575, lng: -46.9056, label: 'Unaí, MG, Brasil' },
  'paracatu mg': { lat: -17.2222, lng: -46.8747, label: 'Paracatu, MG, Brasil' },
  'joao pinheiro mg': { lat: -17.7428, lng: -46.1725, label: 'João Pinheiro, MG, Brasil' },
  'monte carmelo mg': { lat: -18.7258, lng: -47.4983, label: 'Monte Carmelo, MG, Brasil' },
  'coromandel mg': { lat: -18.4736, lng: -47.2003, label: 'Coromandel, MG, Brasil' },
  'ituiutaba mg': { lat: -18.9697, lng: -49.4653, label: 'Ituiutaba, MG, Brasil' },
  'nova ponte mg': { lat: -19.1417, lng: -47.6833, label: 'Nova Ponte, MG, Brasil' },
  'santa luzia mg': { lat: -19.7697, lng: -43.8514, label: 'Santa Luzia, MG, Brasil' },
  'lagamar mg': { lat: -18.1750, lng: -46.8083, label: 'Lagamar, MG, Brasil' },
  'presidente olegario mg': { lat: -18.4178, lng: -46.4181, label: 'Presidente Olegário, MG, Brasil' },
  'belo horizonte mg': { lat: -19.9167, lng: -43.9345, label: 'Belo Horizonte, MG, Brasil' },
  'contagem mg': { lat: -19.9322, lng: -44.0539, label: 'Contagem, MG, Brasil' },
  'betim mg': { lat: -19.9678, lng: -44.1983, label: 'Betim, MG, Brasil' },
  'juiz de fora mg': { lat: -21.7642, lng: -43.3497, label: 'Juiz de Fora, MG, Brasil' },
  'montes claros mg': { lat: -16.7281, lng: -43.8617, label: 'Montes Claros, MG, Brasil' },
  'divinopolis mg': { lat: -20.1439, lng: -44.8917, label: 'Divinópolis, MG, Brasil' },
  'governador valadares mg': { lat: -18.8511, lng: -41.9494, label: 'Governador Valadares, MG, Brasil' },
  'ipatinga mg': { lat: -19.4689, lng: -42.5369, label: 'Ipatinga, MG, Brasil' },
  'seto lagoas mg': { lat: -19.4658, lng: -44.2467, label: 'Sete Lagoas, MG, Brasil' },
  'sete lagoas mg': { lat: -19.4658, lng: -44.2467, label: 'Sete Lagoas, MG, Brasil' },
  'pocos de caldas mg': { lat: -21.7878, lng: -46.5614, label: 'Poços de Caldas, MG, Brasil' },
  'pouso alegre mg': { lat: -22.2300, lng: -45.9364, label: 'Pouso Alegre, MG, Brasil' },
  'varginha mg': { lat: -21.5517, lng: -45.4303, label: 'Varginha, MG, Brasil' },

  // Goiás & DF
  'catalao go': { lat: -18.1691, lng: -47.9463, label: 'Catalão, GO, Brasil' },
  'rio verde go': { lat: -17.7915, lng: -50.9202, label: 'Rio Verde, GO, Brasil' },
  'goiania go': { lat: -16.6869, lng: -49.2648, label: 'Goiânia, GO, Brasil' },
  'aparecida de goiania go': { lat: -16.8228, lng: -49.2481, label: 'Aparecida de Goiânia, GO, Brasil' },
  'anapolis go': { lat: -16.3267, lng: -48.9528, label: 'Anápolis, GO, Brasil' },
  'cristalina go': { lat: -16.7686, lng: -47.6133, label: 'Cristalina, GO, Brasil' },
  'jatai go': { lat: -17.8814, lng: -51.7144, label: 'Jataí, GO, Brasil' },
  'itumbiara go': { lat: -18.4189, lng: -49.2153, label: 'Itumbiara, GO, Brasil' },
  'goiatuba go': { lat: -18.0125, lng: -49.3556, label: 'Goiatuba, GO, Brasil' },
  'mineiros go': { lat: -17.5694, lng: -52.5514, label: 'Mineiros, GO, Brasil' },
  'formosa go': { lat: -15.5367, lng: -47.3344, label: 'Formosa, GO, Brasil' },
  'luziania go': { lat: -16.2528, lng: -47.9500, label: 'Luziânia, GO, Brasil' },
  'caldas novas go': { lat: -17.7442, lng: -48.6258, label: 'Caldas Novas, GO, Brasil' },
  'ipora go': { lat: -16.4419, lng: -51.1178, label: 'Iporá, GO, Brasil' },
  'senador canedo go': { lat: -16.7083, lng: -49.0917, label: 'Senador Canedo, GO, Brasil' },
  'trindade go': { lat: -16.6506, lng: -49.4897, label: 'Trindade, GO, Brasil' },
  'santa helena de goias go': { lat: -17.8136, lng: -50.5969, label: 'Santa Helena de Goiás, GO, Brasil' },
  'brasilia df': { lat: -15.7975, lng: -47.8919, label: 'Brasília, DF, Brasil' },

  // São Paulo
  'sao paulo sp': { lat: -23.5505, lng: -46.6333, label: 'São Paulo, SP, Brasil' },
  'santos sp': { lat: -23.9608, lng: -46.3339, label: 'Santos, SP, Brasil' },
  'guaruja sp': { lat: -23.9930, lng: -46.2570, label: 'Guarujá, SP, Brasil' },
  'cubatao sp': { lat: -23.8950, lng: -46.4253, label: 'Cubatão, SP, Brasil' },
  'campinas sp': { lat: -22.9099, lng: -47.0626, label: 'Campinas, SP, Brasil' },
  'ribeirao preto sp': { lat: -21.1767, lng: -47.8208, label: 'Ribeirão Preto, SP, Brasil' },
  'franca sp': { lat: -20.5386, lng: -47.4008, label: 'Franca, SP, Brasil' },
  'sao jose do rio preto sp': { lat: -20.8113, lng: -49.3758, label: 'São José do Rio Preto, SP, Brasil' },
  'sorocaba sp': { lat: -23.5015, lng: -47.4526, label: 'Sorocaba, SP, Brasil' },
  'barretos sp': { lat: -20.5572, lng: -48.5678, label: 'Barretos, SP, Brasil' },
  'pontes gestal sp': { lat: -20.1772, lng: -49.7042, label: 'Pontes Gestal, SP, Brasil' },
  'castilho sp': { lat: -20.8661, lng: -51.4883, label: 'Castilho, SP, Brasil' },
  'pereira barreto sp': { lat: -20.6381, lng: -51.1097, label: 'Pereira Barreto, SP, Brasil' },
  'aracatuba sp': { lat: -21.2089, lng: -50.4328, label: 'Araçatuba, SP, Brasil' },
  'bauru sp': { lat: -22.3147, lng: -49.0606, label: 'Bauru, SP, Brasil' },
  'piracicaba sp': { lat: -22.7338, lng: -47.6476, label: 'Piracicaba, SP, Brasil' },
  'limeira sp': { lat: -22.5647, lng: -47.4017, label: 'Limeira, SP, Brasil' },
  'paulinia sp': { lat: -22.7611, lng: -47.1539, label: 'Paulínia, SP, Brasil' },
  'jundiai sp': { lat: -23.1857, lng: -46.8978, label: 'Jundiaí, SP, Brasil' },
  'sao carlos sp': { lat: -22.0175, lng: -47.8908, label: 'São Carlos, SP, Brasil' },
  'araraquara sp': { lat: -21.7944, lng: -48.1758, label: 'Araraquara, SP, Brasil' },
  'presidente prudente sp': { lat: -22.1256, lng: -51.3889, label: 'Presidente Prudente, SP, Brasil' },
  'marilia sp': { lat: -22.2139, lng: -49.9458, label: 'Marília, SP, Brasil' },
  'oulinhos sp': { lat: -22.9789, lng: -49.8706, label: 'Ourinhos, SP, Brasil' },
  'ourinhos sp': { lat: -22.9789, lng: -49.8706, label: 'Ourinhos, SP, Brasil' },
  'assis sp': { lat: -22.6617, lng: -50.4178, label: 'Assis, SP, Brasil' },
  'guarulhos sp': { lat: -23.4542, lng: -46.5333, label: 'Guarulhos, SP, Brasil' },
  'sao bernardo do campo sp': { lat: -23.6939, lng: -46.5650, label: 'São Bernardo do Campo, SP, Brasil' },

  // Mato Grosso & Mato Grosso do Sul
  'cuiaba mt': { lat: -15.6010, lng: -56.0974, label: 'Cuiabá, MT, Brasil' },
  'varzea grande mt': { lat: -15.6469, lng: -56.1325, label: 'Várzea Grande, MT, Brasil' },
  'rondonopolis mt': { lat: -16.4674, lng: -54.6347, label: 'Rondonópolis, MT, Brasil' },
  'sinop mt': { lat: -11.8598, lng: -55.5031, label: 'Sinop, MT, Brasil' },
  'sorriso mt': { lat: -12.5507, lng: -55.7126, label: 'Sorriso, MT, Brasil' },
  'lucas do rio verde mt': { lat: -13.0645, lng: -55.9103, label: 'Lucas do Rio Verde, MT, Brasil' },
  'nova mutum mt': { lat: -13.8294, lng: -56.0792, label: 'Nova Mutum, MT, Brasil' },
  'primavera do leste mt': { lat: -15.5591, lng: -54.2965, label: 'Primavera do Leste, MT, Brasil' },
  'campo verde mt': { lat: -15.5456, lng: -55.1669, label: 'Campo Verde, MT, Brasil' },
  'campo novo do parecis mt': { lat: -13.6756, lng: -57.8897, label: 'Campo Novo do Parecis, MT, Brasil' },
  'sapezal mt': { lat: -13.5475, lng: -58.8144, label: 'Sapezal, MT, Brasil' },
  'tangara da serra mt': { lat: -14.6228, lng: -57.4933, label: 'Tangará da Serra, MT, Brasil' },
  'barra do garcas mt': { lat: -15.8900, lng: -52.2567, label: 'Barra do Garças, MT, Brasil' },
  'querencia mt': { lat: -12.6078, lng: -52.1906, label: 'Querência, MT, Brasil' },
  'confresa mt': { lat: -10.6439, lng: -51.5694, label: 'Confresa, MT, Brasil' },
  'caceres mt': { lat: -16.0764, lng: -57.6817, label: 'Cáceres, MT, Brasil' },
  'diamantino mt': { lat: -14.4042, lng: -56.4461, label: 'Diamantino, MT, Brasil' },
  'alta floresta mt': { lat: -9.8756, lng: -56.0861, label: 'Alta Floresta, MT, Brasil' },
  'alto araguaia mt': { lat: -17.3147, lng: -53.2158, label: 'Alto Araguaia, MT, Brasil' },

  'campo grande ms': { lat: -20.4697, lng: -54.6201, label: 'Campo Grande, MS, Brasil' },
  'dourados ms': { lat: -22.2235, lng: -54.8064, label: 'Dourados, MS, Brasil' },
  'tres lagoas ms': { lat: -20.7847, lng: -51.7042, label: 'Três Lagoas, MS, Brasil' },
  'rio verde de mato grosso ms': { lat: -18.9181, lng: -54.8442, label: 'Rio Verde de Mato Grosso, MS, Brasil' },
  'maracaju ms': { lat: -21.6144, lng: -55.1683, label: 'Maracaju, MS, Brasil' },
  'ponta pora ms': { lat: -22.5361, lng: -55.7256, label: 'Ponta Porã, MS, Brasil' },
  'navirai ms': { lat: -23.0650, lng: -54.1906, label: 'Naviraí, MS, Brasil' },
  'nova andradina ms': { lat: -22.2397, lng: -53.3431, label: 'Nova Andradina, MS, Brasil' },
  'sao gabriel do oeste ms': { lat: -19.3925, lng: -54.5658, label: 'São Gabriel do Oeste, MS, Brasil' },
  'sidrolandia ms': { lat: -20.9319, lng: -54.9614, label: 'Sidrolândia, MS, Brasil' },
  'corumba ms': { lat: -19.0097, lng: -57.6533, label: 'Corumbá, MS, Brasil' },
  'chapadão do sul ms': { lat: -18.7933, lng: -52.6219, label: 'Chapadão do Sul, MS, Brasil' },
  'chapadao do sul ms': { lat: -18.7933, lng: -52.6219, label: 'Chapadão do Sul, MS, Brasil' },
  'costa rica ms': { lat: -18.5433, lng: -53.1286, label: 'Costa Rica, MS, Brasil' },

  // Paraná & Santa Catarina & Rio Grande do Sul
  'curitiba pr': { lat: -25.4284, lng: -49.2733, label: 'Curitiba, PR, Brasil' },
  'paranagua pr': { lat: -25.5204, lng: -48.5093, label: 'Paranaguá, PR, Brasil' },
  'londrina pr': { lat: -23.3045, lng: -51.1696, label: 'Londrina, PR, Brasil' },
  'maringa pr': { lat: -23.4210, lng: -51.9331, label: 'Maringá, PR, Brasil' },
  'cascavel pr': { lat: -24.9578, lng: -53.4595, label: 'Cascavel, PR, Brasil' },
  'foz do iguacu pr': { lat: -25.5469, lng: -54.5882, label: 'Foz do Iguaçu, PR, Brasil' },
  'ponta grossa pr': { lat: -25.0994, lng: -50.1583, label: 'Ponta Grossa, PR, Brasil' },
  'guarapuava pr': { lat: -25.3906, lng: -51.4628, label: 'Guarapuava, PR, Brasil' },
  'toledo pr': { lat: -24.7139, lng: -53.7431, label: 'Toledo, PR, Brasil' },
  'campo mourao pr': { lat: -24.0458, lng: -52.3789, label: 'Campo Mourão, PR, Brasil' },
  'castro pr': { lat: -24.7911, lng: -50.0119, label: 'Castro, PR, Brasil' },

  'itajai sc': { lat: -26.9078, lng: -48.6619, label: 'Itajaí, SC, Brasil' },
  'florianopolis sc': { lat: -27.5954, lng: -48.5480, label: 'Florianópolis, SC, Brasil' },
  'joinville sc': { lat: -26.3045, lng: -48.8487, label: 'Joinville, SC, Brasil' },
  'blumenau sc': { lat: -26.9194, lng: -49.0661, label: 'Blumenau, SC, Brasil' },
  'chapeco sc': { lat: -27.1004, lng: -52.6152, label: 'Chapecó, SC, Brasil' },
  'sao francisco do sul sc': { lat: -26.2433, lng: -48.6381, label: 'São Francisco do Sul, SC, Brasil' },
  'imbituba sc': { lat: -28.2400, lng: -48.6703, label: 'Imbituba, SC, Brasil' },

  'porto alegre rs': { lat: -30.0346, lng: -51.2177, label: 'Porto Alegre, RS, Brasil' },
  'rio grande rs': { lat: -32.0350, lng: -52.0986, label: 'Rio Grande, RS, Brasil' },
  'passo fundo rs': { lat: -28.2612, lng: -52.4083, label: 'Passo Fundo, RS, Brasil' },
  'caxias do sul rs': { lat: -29.1678, lng: -51.1794, label: 'Caxias do Sul, RS, Brasil' },
  'santa maria rs': { lat: -29.6842, lng: -53.8069, label: 'Santa Maria, RS, Brasil' },
  'pelotas rs': { lat: -31.7654, lng: -52.3376, label: 'Pelotas, RS, Brasil' },
  'ijui rs': { lat: -28.3878, lng: -53.9147, label: 'Ijuí, RS, Brasil' },
  'cruz alta rs': { lat: -28.6389, lng: -53.6064, label: 'Cruz Alta, RS, Brasil' },

  // Bahia, Matopiba & Outros Estados
  'luis eduardo magalhaes ba': { lat: -12.0968, lng: -45.7872, label: 'Luís Eduardo Magalhães, BA, Brasil' },
  'barreiras ba': { lat: -12.1528, lng: -44.9978, label: 'Barreiras, BA, Brasil' },
  'salvador ba': { lat: -12.9777, lng: -38.5016, label: 'Salvador, BA, Brasil' },
  'feira de santana ba': { lat: -12.2664, lng: -38.9663, label: 'Feira de Santana, BA, Brasil' },
  'vitoria da conquista ba': { lat: -14.8661, lng: -40.8394, label: 'Vitória da Conquista, BA, Brasil' },
  'ilheus ba': { lat: -14.7936, lng: -39.0464, label: 'Ilhéus, BA, Brasil' },
  'candeias ba': { lat: -12.6719, lng: -38.5283, label: 'Candeias, BA, Brasil' },
  'palmas to': { lat: -10.1844, lng: -48.3336, label: 'Palmas, TO, Brasil' },
  'porto nacional to': { lat: -10.7083, lng: -48.4172, label: 'Porto Nacional, TO, Brasil' },
  'araguaina to': { lat: -7.1911, lng: -48.2072, label: 'Araguaína, TO, Brasil' },
  'gurupi to': { lat: -11.7297, lng: -49.0686, label: 'Gurupi, TO, Brasil' },
  'balsas ma': { lat: -7.5322, lng: -46.0378, label: 'Balsas, MA, Brasil' },
  'imperatriz ma': { lat: -5.5264, lng: -47.4778, label: 'Imperatriz, MA, Brasil' },
  'sao luis ma': { lat: -2.5307, lng: -44.3068, label: 'São Luís, MA, Brasil' },
  'porto velho ro': { lat: -8.7619, lng: -63.9039, label: 'Porto Velho, RO, Brasil' },
  'vilhena ro': { lat: -12.7406, lng: -60.1458, label: 'Vilhena, RO, Brasil' },
  'ji parana ro': { lat: -10.8828, lng: -61.9458, label: 'Ji-Paraná, RO, Brasil' },
  'ariquemes ro': { lat: -9.9133, lng: -63.0408, label: 'Ariquemes, RO, Brasil' },
  'rio de janeiro rj': { lat: -22.9068, lng: -43.1729, label: 'Rio de Janeiro, RJ, Brasil' },
  'vitoria es': { lat: -20.3155, lng: -40.3128, label: 'Vitória, ES, Brasil' },
  'linhares es': { lat: -19.3911, lng: -40.0722, label: 'Linhares, ES, Brasil' },
  'recife pe': { lat: -8.0578, lng: -34.8829, label: 'Recife, PE, Brasil' },
  'suape pe': { lat: -8.3972, lng: -34.9750, label: 'Suape, PE, Brasil' },
  'aracaju se': { lat: -10.9472, lng: -37.0731, label: 'Aracaju, SE, Brasil' },
  'maceio al': { lat: -9.6658, lng: -35.7353, label: 'Maceió, AL, Brasil' },
  'fortaleza ce': { lat: -3.7319, lng: -38.5267, label: 'Fortaleza, CE, Brasil' },
  'natal rn': { lat: -5.7945, lng: -35.2110, label: 'Natal, RN, Brasil' },
  'joao pessoa pb': { lat: -7.1150, lng: -34.8631, label: 'João Pessoa, PB, Brasil' },
  'teresina pi': { lat: -5.0920, lng: -42.8038, label: 'Teresina, PI, Brasil' },
  'belem pa': { lat: -1.4558, lng: -48.4902, label: 'Belém, PA, Brasil' },
  'barcarena pa': { lat: -1.5058, lng: -48.6258, label: 'Barcarena, PA, Brasil' },
  'santarem pa': { lat: -2.4431, lng: -54.7083, label: 'Santarém, PA, Brasil' },
  'maraba pa': { lat: -5.3686, lng: -49.1178, label: 'Marabá, PA, Brasil' },
  'manaus am': { lat: -3.1190, lng: -60.0217, label: 'Manaus, AM, Brasil' },

  // === EXPANSÃO LOGÍSTICA & AGRO (CENTRO-OESTE MG, TRIÂNGULO, GO, SP, PR, MS, MT, SUL, MATOPIBA) ===
  // Minas Gerais (Centro-Oeste, Triângulo, Alto Paranaíba, Sul, Noroeste)
  'sao sebastiao do oeste mg': { lat: -20.2764, lng: -45.0044, label: 'São Sebastião do Oeste, MG, Brasil' },
  'formiga mg': { lat: -20.4644, lng: -45.4264, label: 'Formiga, MG, Brasil' },
  'arcos mg': { lat: -20.2819, lng: -45.5408, label: 'Arcos, MG, Brasil' },
  'itauna mg': { lat: -20.0753, lng: -44.5764, label: 'Itaúna, MG, Brasil' },
  'para de minas mg': { lat: -19.8603, lng: -44.6083, label: 'Pará de Minas, MG, Brasil' },
  'nova serrana mg': { lat: -19.8758, lng: -44.9839, label: 'Nova Serrana, MG, Brasil' },
  'bom despacho mg': { lat: -19.7364, lng: -45.2522, label: 'Bom Despacho, MG, Brasil' },
  'lagoa da prata mg': { lat: -20.0225, lng: -45.5436, label: 'Lagoa da Prata, MG, Brasil' },
  'santo antonio do monte mg': { lat: -20.0872, lng: -45.2939, label: 'Santo Antônio do Monte, MG, Brasil' },
  'claudio mg': { lat: -20.4436, lng: -44.7658, label: 'Cláudio, MG, Brasil' },
  'carmo do cajuru mg': { lat: -20.1847, lng: -44.7706, label: 'Carmo do Cajuru, MG, Brasil' },
  'oliveira mg': { lat: -20.6964, lng: -44.8272, label: 'Oliveira, MG, Brasil' },
  'pitangui mg': { lat: -19.6831, lng: -44.8903, label: 'Pitangui, MG, Brasil' },
  'luz mg': { lat: -19.8014, lng: -45.6856, label: 'Luz, MG, Brasil' },
  'piumhi mg': { lat: -20.4647, lng: -45.9578, label: 'Piumhi, MG, Brasil' },
  'bambui mg': { lat: -20.0064, lng: -45.9769, label: 'Bambuí, MG, Brasil' },
  'iguatama mg': { lat: -20.1742, lng: -45.7108, label: 'Iguatama, MG, Brasil' },
  'itapecerica mg': { lat: -20.4728, lng: -45.1253, label: 'Itapecerica, MG, Brasil' },
  'sao goncalo do para mg': { lat: -19.9822, lng: -44.8617, label: 'São Gonçalo do Pará, MG, Brasil' },
  'pedra do indaia mg': { lat: -20.2583, lng: -45.2175, label: 'Pedra do Indaiá, MG, Brasil' },
  'campo belo mg': { lat: -20.8972, lng: -45.2769, label: 'Campo Belo, MG, Brasil' },
  'lavras mg': { lat: -21.2453, lng: -45.0000, label: 'Lavras, MG, Brasil' },
  'tres coracoes mg': { lat: -21.6958, lng: -45.2589, label: 'Três Corações, MG, Brasil' },
  'tres pontas mg': { lat: -21.3672, lng: -45.5128, label: 'Três Pontas, MG, Brasil' },
  'boa esperanca mg': { lat: -21.0900, lng: -45.5658, label: 'Boa Esperança, MG, Brasil' },
  'alfenas mg': { lat: -21.4289, lng: -45.9464, label: 'Alfenas, MG, Brasil' },
  'alpinopolis mg': { lat: -20.8633, lng: -46.3878, label: 'Alpinópolis, MG, Brasil' },
  'pratapolis mg': { lat: -20.7328, lng: -46.8539, label: 'Pratápolis, MG, Brasil' },
  'sao sebastiao do paraiso mg': { lat: -20.9169, lng: -46.9914, label: 'São Sebastião do Paraíso, MG, Brasil' },
  'guaxupe mg': { lat: -21.3053, lng: -46.7128, label: 'Guaxupé, MG, Brasil' },
  'perdizes mg': { lat: -19.3528, lng: -47.2917, label: 'Perdizes, MG, Brasil' },
  'prata mg': { lat: -19.3072, lng: -48.9242, label: 'Prata, MG, Brasil' },
  'sao gotardo mg': { lat: -19.3111, lng: -46.0489, label: 'São Gotardo, MG, Brasil' },
  'rio paranaiba mg': { lat: -19.1939, lng: -46.2469, label: 'Rio Paranaíba, MG, Brasil' },
  'carmo do paranaiba mg': { lat: -19.0008, lng: -46.3161, label: 'Carmo do Paranaíba, MG, Brasil' },
  'varjao de minas mg': { lat: -18.3778, lng: -46.0319, label: 'Varjão de Minas, MG, Brasil' },
  'vazante mg': { lat: -17.9869, lng: -46.9078, label: 'Vazante, MG, Brasil' },
  'campos altos mg': { lat: -19.6961, lng: -46.1711, label: 'Campos Altos, MG, Brasil' },
  'ibia mg': { lat: -19.4783, lng: -46.5389, label: 'Ibiá, MG, Brasil' },
  'serra do salitre mg': { lat: -19.1111, lng: -46.6908, label: 'Serra do Salitre, MG, Brasil' },
  'tapira mg': { lat: -19.9219, lng: -46.8231, label: 'Tapira, MG, Brasil' },
  'conquista mg': { lat: -19.9369, lng: -47.5419, label: 'Conquista, MG, Brasil' },
  'conceicao das alagoas mg': { lat: -19.9147, lng: -48.3886, label: 'Conceição das Alagoas, MG, Brasil' },
  'campo florido mg': { lat: -19.7614, lng: -48.5719, label: 'Campo Florido, MG, Brasil' },
  'planura mg': { lat: -20.1381, lng: -48.7028, label: 'Planura, MG, Brasil' },
  'fronteira mg': { lat: -20.2669, lng: -49.2008, label: 'Fronteira, MG, Brasil' },
  'comendador gomes mg': { lat: -19.6978, lng: -49.0758, label: 'Comendador Gomes, MG, Brasil' },
  'campina verde mg': { lat: -19.5356, lng: -49.4864, label: 'Campina Verde, MG, Brasil' },
  'carneirinho mg': { lat: -19.7014, lng: -50.6953, label: 'Carneirinho, MG, Brasil' },
  'limeira do oeste mg': { lat: -19.5306, lng: -50.5808, label: 'Limeira do Oeste, MG, Brasil' },
  'santa vitoria mg': { lat: -18.8386, lng: -50.1214, label: 'Santa Vitória, MG, Brasil' },
  'capinopolis mg': { lat: -18.6819, lng: -49.5697, label: 'Capinópolis, MG, Brasil' },
  'centralina mg': { lat: -18.5836, lng: -49.1989, label: 'Centralina, MG, Brasil' },
  'canapolis mg': { lat: -18.7253, lng: -49.2044, label: 'Canápolis, MG, Brasil' },
  'tupaciguara mg': { lat: -18.5922, lng: -48.7050, label: 'Tupaciguara, MG, Brasil' },
  'estrela do sul mg': { lat: -18.7458, lng: -47.6928, label: 'Estrela do Sul, MG, Brasil' },
  'romaria mg': { lat: -18.8828, lng: -47.5844, label: 'Romaria, MG, Brasil' },
  'irai de minas mg': { lat: -18.9839, lng: -47.4606, label: 'Iraí de Minas, MG, Brasil' },
  'indianopolis mg': { lat: -19.0386, lng: -47.9169, label: 'Indianópolis, MG, Brasil' },
  'abadia dos dourados mg': { lat: -18.4900, lng: -47.4042, label: 'Abadia dos Dourados, MG, Brasil' },
  'curvelo mg': { lat: -18.7564, lng: -44.4308, label: 'Curvelo, MG, Brasil' },
  'abaete mg': { lat: -19.1600, lng: -45.4458, label: 'Abaeté, MG, Brasil' },
  'pompeu mg': { lat: -19.2244, lng: -44.9353, label: 'Pompéu, MG, Brasil' },
  'barbacena mg': { lat: -21.2258, lng: -43.7736, label: 'Barbacena, MG, Brasil' },
  'conselheiro lafaiete mg': { lat: -20.6597, lng: -43.7856, label: 'Conselheiro Lafaiete, MG, Brasil' },
  'sao joao del rei mg': { lat: -21.1356, lng: -44.2617, label: 'São João del-Rei, MG, Brasil' },
  'pirapora mg': { lat: -17.3450, lng: -44.9419, label: 'Pirapora, MG, Brasil' },
  'buritis mg': { lat: -15.6178, lng: -46.4233, label: 'Buritis, MG, Brasil' },
  'arinos mg': { lat: -15.9169, lng: -46.1056, label: 'Arinos, MG, Brasil' },
  'teofilo otoni mg': { lat: -17.8575, lng: -41.5053, label: 'Teófilo Otoni, MG, Brasil' },
  'janauba mg': { lat: -15.8025, lng: -43.3089, label: 'Janaúba, MG, Brasil' },
  'ribeirao das neves mg': { lat: -19.7669, lng: -44.0869, label: 'Ribeirão das Neves, MG, Brasil' },
  'nova lima mg': { lat: -19.9858, lng: -43.8469, label: 'Nova Lima, MG, Brasil' },
  'pedro leopoldo mg': { lat: -19.6181, lng: -44.0431, label: 'Pedro Leopoldo, MG, Brasil' },
  'vespasiano mg': { lat: -19.6919, lng: -43.9233, label: 'Vespasiano, MG, Brasil' },

  // Goiás (Sudoeste, Sul, Centro, Entorno, Norte)
  'montividiu go': { lat: -17.4439, lng: -51.1739, label: 'Montividiu, GO, Brasil' },
  'quirinopolis go': { lat: -18.4483, lng: -50.4517, label: 'Quirinópolis, GO, Brasil' },
  'acreuna go': { lat: -17.3958, lng: -50.3769, label: 'Acreúna, GO, Brasil' },
  'maurilandia go': { lat: -17.9711, lng: -50.3347, label: 'Maurilândia, GO, Brasil' },
  'castelandia go': { lat: -18.0881, lng: -50.1981, label: 'Castelândia, GO, Brasil' },
  'turvelandia go': { lat: -17.8531, lng: -50.3036, label: 'Turvelândia, GO, Brasil' },
  'indiara go': { lat: -17.1419, lng: -49.9869, label: 'Indiara, GO, Brasil' },
  'palmeiras de goias go': { lat: -16.8050, lng: -49.9258, label: 'Palmeiras de Goiás, GO, Brasil' },
  'edeia go': { lat: -17.3389, lng: -49.9314, label: 'Edéia, GO, Brasil' },
  'jandaia go': { lat: -17.0489, lng: -50.1469, label: 'Jandaia, GO, Brasil' },
  'parauna go': { lat: -16.9478, lng: -50.4486, label: 'Paraúna, GO, Brasil' },
  'chapadao do ceu go': { lat: -18.4042, lng: -52.5569, label: 'Chapadão do Céu, GO, Brasil' },
  'serranopolis go': { lat: -18.3056, lng: -51.9619, label: 'Serranópolis, GO, Brasil' },
  'caiaponia go': { lat: -16.9567, lng: -51.8103, label: 'Caiapônia, GO, Brasil' },
  'porteirao go': { lat: -17.8158, lng: -50.1636, label: 'Porteirão, GO, Brasil' },
  'bom jesus de goias go': { lat: -18.2153, lng: -49.7419, label: 'Bom Jesus de Goiás, GO, Brasil' },
  'cachoeira alta go': { lat: -18.7631, lng: -50.9417, label: 'Cachoeira Alta, GO, Brasil' },
  'paranaiguara go': { lat: -18.9158, lng: -50.6542, label: 'Paranaiguara, GO, Brasil' },
  'sao simao go': { lat: -18.9911, lng: -50.5439, label: 'São Simão, GO, Brasil' },
  'morrinhos go': { lat: -17.7311, lng: -49.1014, label: 'Morrinhos, GO, Brasil' },
  'piracanjuba go': { lat: -17.3028, lng: -49.0178, label: 'Piracanjuba, GO, Brasil' },
  'bela vista de goias go': { lat: -16.9728, lng: -48.9528, label: 'Bela Vista de Goiás, GO, Brasil' },
  'pires do rio go': { lat: -17.3011, lng: -48.2797, label: 'Pires do Rio, GO, Brasil' },
  'ipameri go': { lat: -17.7219, lng: -48.1597, label: 'Ipameri, GO, Brasil' },
  'campo alegre de goias go': { lat: -17.6406, lng: -47.7789, label: 'Campo Alegre de Goiás, GO, Brasil' },
  'ouvidor go': { lat: -18.2342, lng: -47.8389, label: 'Ouvidor, GO, Brasil' },
  'buriti alegre go': { lat: -18.1442, lng: -49.0439, label: 'Buriti Alegre, GO, Brasil' },
  'pontalina go': { lat: -17.5256, lng: -49.4489, label: 'Pontalina, GO, Brasil' },
  'vicentinopolis go': { lat: -17.7353, lng: -49.8058, label: 'Vicentinópolis, GO, Brasil' },
  'joviania go': { lat: -17.8039, lng: -49.6122, label: 'Joviânia, GO, Brasil' },
  'inhumas go': { lat: -16.3578, lng: -49.4961, label: 'Inhumas, GO, Brasil' },
  'itaberai go': { lat: -16.0203, lng: -49.8103, label: 'Itaberaí, GO, Brasil' },
  'ceres go': { lat: -15.3083, lng: -49.5983, label: 'Ceres, GO, Brasil' },
  'uruacu go': { lat: -14.5247, lng: -49.1408, label: 'Uruaçu, GO, Brasil' },
  'porangatu go': { lat: -13.4408, lng: -49.1486, label: 'Porangatu, GO, Brasil' },
  'jaragua go': { lat: -15.7569, lng: -49.3344, label: 'Jaraguá, GO, Brasil' },
  'goianesia go': { lat: -15.3175, lng: -49.1175, label: 'Goianésia, GO, Brasil' },
  'valparaiso de goias go': { lat: -16.0658, lng: -47.9758, label: 'Valparaíso de Goiás, GO, Brasil' },
  'aguas lindas de goias go': { lat: -15.7617, lng: -48.2817, label: 'Águas Lindas de Goiás, GO, Brasil' },
  'novo gama go': { lat: -16.0594, lng: -48.0394, label: 'Novo Gama, GO, Brasil' },
  'planaltina go': { lat: -15.4528, lng: -47.6142, label: 'Planaltina, GO, Brasil' },
  'silvania go': { lat: -16.6589, lng: -48.6081, label: 'Silvânia, GO, Brasil' },
  'vianopolis go': { lat: -16.7422, lng: -48.5161, label: 'Vianópolis, GO, Brasil' },
  'orizona go': { lat: -17.0314, lng: -48.2958, label: 'Orizona, GO, Brasil' },
  'santo antonio da barra go': { lat: -17.5639, lng: -50.6389, label: 'Santo Antônio da Barra, GO, Brasil' },
  'rio quente go': { lat: -17.7747, lng: -48.7731, label: 'Rio Quente, GO, Brasil' },
  'santa rita do araguaia go': { lat: -17.3256, lng: -53.2056, label: 'Santa Rita do Araguaia, GO, Brasil' },
  'perolandia go': { lat: -17.5297, lng: -52.0669, label: 'Perolândia, GO, Brasil' },
  'aparecida do rio doce go': { lat: -18.2967, lng: -51.1436, label: 'Aparecida do Rio Doce, GO, Brasil' },
  'gouvelandia go': { lat: -18.4458, lng: -50.0686, label: 'Gouvelândia, GO, Brasil' },
  'inaciolandia go': { lat: -18.4886, lng: -49.9858, label: 'Inaciolândia, GO, Brasil' },
  'cacu go': { lat: -18.5567, lng: -51.1308, label: 'Caçu, GO, Brasil' },
  'itaruma go': { lat: -18.7689, lng: -51.3489, label: 'Itarumã, GO, Brasil' },
  'itaja go': { lat: -19.0669, lng: -51.5439, label: 'Itajá, GO, Brasil' },
  'lagoa santa go': { lat: -19.1819, lng: -51.3858, label: 'Lagoa Santa, GO, Brasil' },

  // São Paulo (Interior & Polos Agro/Industriais)
  'orlandia sp': { lat: -20.7206, lng: -47.8878, label: 'Orlândia, SP, Brasil' },
  'sao joaquim da barra sp': { lat: -20.5814, lng: -47.8550, label: 'São Joaquim da Barra, SP, Brasil' },
  'ituverava sp': { lat: -20.3394, lng: -47.7808, label: 'Ituverava, SP, Brasil' },
  'igarapava sp': { lat: -20.0383, lng: -47.7469, label: 'Igarapava, SP, Brasil' },
  'miguelopolis sp': { lat: -20.1794, lng: -48.0319, label: 'Miguelópolis, SP, Brasil' },
  'guaira sp': { lat: -20.3183, lng: -48.3106, label: 'Guaíra, SP, Brasil' },
  'colombia sp': { lat: -20.1764, lng: -48.6892, label: 'Colômbia, SP, Brasil' },
  'olimpia sp': { lat: -20.7372, lng: -48.9147, label: 'Olímpia, SP, Brasil' },
  'bebedouro sp': { lat: -20.9494, lng: -48.4792, label: 'Bebedouro, SP, Brasil' },
  'catanduva sp': { lat: -21.1378, lng: -48.9728, label: 'Catanduva, SP, Brasil' },
  'jaboticabal sp': { lat: -21.2547, lng: -48.3222, label: 'Jaboticabal, SP, Brasil' },
  'sertaozinho sp': { lat: -21.1378, lng: -47.9903, label: 'Sertãozinho, SP, Brasil' },
  'batatais sp': { lat: -20.8911, lng: -47.5850, label: 'Batatais, SP, Brasil' },
  'cravinhos sp': { lat: -21.3403, lng: -47.7294, label: 'Cravinhos, SP, Brasil' },
  'matao sp': { lat: -21.6033, lng: -48.3653, label: 'Matão, SP, Brasil' },
  'taquaritinga sp': { lat: -21.4061, lng: -48.5047, label: 'Taquaritinga, SP, Brasil' },
  'monte alto sp': { lat: -21.2611, lng: -48.4958, label: 'Monte Alto, SP, Brasil' },
  'votuporanga sp': { lat: -20.4228, lng: -49.9728, label: 'Votuporanga, SP, Brasil' },
  'fernandopolis sp': { lat: -20.2839, lng: -50.2464, label: 'Fernandópolis, SP, Brasil' },
  'jales sp': { lat: -20.2689, lng: -50.5458, label: 'Jales, SP, Brasil' },
  'santa fe do sul sp': { lat: -20.2111, lng: -50.9258, label: 'Santa Fé do Sul, SP, Brasil' },
  'mirassol sp': { lat: -20.8192, lng: -49.5211, label: 'Mirassol, SP, Brasil' },
  'jose bonifacio sp': { lat: -21.0528, lng: -49.6881, label: 'José Bonifácio, SP, Brasil' },
  'lins sp': { lat: -21.6786, lng: -49.7425, label: 'Lins, SP, Brasil' },
  'penapolis sp': { lat: -21.4197, lng: -50.0775, label: 'Penápolis, SP, Brasil' },
  'birigui sp': { lat: -21.2886, lng: -50.3400, label: 'Birigui, SP, Brasil' },
  'andradina sp': { lat: -20.8961, lng: -51.3794, label: 'Andradina, SP, Brasil' },
  'ilha solteira sp': { lat: -20.4328, lng: -51.3425, label: 'Ilha Solteira, SP, Brasil' },
  'dracena sp': { lat: -21.4825, lng: -51.5328, label: 'Dracena, SP, Brasil' },
  'adamantina sp': { lat: -21.6853, lng: -51.0725, label: 'Adamantina, SP, Brasil' },
  'tupa sp': { lat: -21.9347, lng: -50.5136, label: 'Tupã, SP, Brasil' },
  'paraguacu paulista sp': { lat: -22.4128, lng: -50.5758, label: 'Paraguaçu Paulista, SP, Brasil' },
  'santa cruz do rio pardo sp': { lat: -22.8989, lng: -49.6325, label: 'Santa Cruz do Rio Pardo, SP, Brasil' },
  'avare sp': { lat: -23.1056, lng: -48.9256, label: 'Avaré, SP, Brasil' },
  'botucatu sp': { lat: -22.8858, lng: -48.4450, label: 'Botucatu, SP, Brasil' },
  'sao manuel sp': { lat: -22.7311, lng: -48.5706, label: 'São Manuel, SP, Brasil' },
  'iaras sp': { lat: -22.8719, lng: -49.1642, label: 'Iaras, SP, Brasil' },
  'jau sp': { lat: -22.2961, lng: -48.5578, label: 'Jaú, SP, Brasil' },
  'lencois paulista sp': { lat: -22.5986, lng: -48.8003, label: 'Lençóis Paulista, SP, Brasil' },
  'itapui sp': { lat: -22.2344, lng: -48.7189, label: 'Itapuí, SP, Brasil' },
  'itapetininga sp': { lat: -23.5917, lng: -48.0531, label: 'Itapetininga, SP, Brasil' },
  'itapeva sp': { lat: -23.9822, lng: -48.8756, label: 'Itapeva, SP, Brasil' },
  'araras sp': { lat: -22.3572, lng: -47.3842, label: 'Araras, SP, Brasil' },
  'leme sp': { lat: -22.1856, lng: -47.3903, label: 'Leme, SP, Brasil' },
  'pirassununga sp': { lat: -21.9961, lng: -47.4258, label: 'Pirassununga, SP, Brasil' },
  'porto ferreira sp': { lat: -21.8539, lng: -47.4792, label: 'Porto Ferreira, SP, Brasil' },
  'rio claro sp': { lat: -22.4114, lng: -47.5614, label: 'Rio Claro, SP, Brasil' },
  'americana sp': { lat: -22.7392, lng: -47.3314, label: 'Americana, SP, Brasil' },
  'sumare sp': { lat: -22.8219, lng: -47.2669, label: 'Sumaré, SP, Brasil' },
  'indaiatuba sp': { lat: -23.0903, lng: -47.2181, label: 'Indaiatuba, SP, Brasil' },
  'itu sp': { lat: -23.2642, lng: -47.2992, label: 'Itu, SP, Brasil' },
  'mogi mirim sp': { lat: -22.4319, lng: -46.9578, label: 'Mogi Mirim, SP, Brasil' },
  'mogi guacu sp': { lat: -22.3719, lng: -46.9439, label: 'Mogi Guaçu, SP, Brasil' },
  'sao joao da boa vista sp': { lat: -21.9692, lng: -46.7981, label: 'São João da Boa Vista, SP, Brasil' },
  'casa branca sp': { lat: -21.7739, lng: -47.0861, label: 'Casa Branca, SP, Brasil' },
  'mococa sp': { lat: -21.4678, lng: -47.0047, label: 'Mococa, SP, Brasil' },
  'taubate sp': { lat: -23.0264, lng: -45.5553, label: 'Taubaté, SP, Brasil' },
  'sao jose dos campos sp': { lat: -23.1791, lng: -45.8872, label: 'São José dos Campos, SP, Brasil' },
  'jacarei sp': { lat: -23.3053, lng: -45.9658, label: 'Jacareí, SP, Brasil' },
  'guariba sp': { lat: -21.3600, lng: -48.2283, label: 'Guariba, SP, Brasil' },
  'pontal sp': { lat: -21.0225, lng: -48.0372, label: 'Pontal, SP, Brasil' },
  'pitangueiras sp': { lat: -21.0094, lng: -48.2217, label: 'Pitangueiras, SP, Brasil' },
  'morro agudo sp': { lat: -20.7314, lng: -48.0578, label: 'Morro Agudo, SP, Brasil' },

  // Paraná, MS, MT, RS, SC, TO, BA adicionais
  'apucarana pr': { lat: -23.5508, lng: -51.4608, label: 'Apucarana, PR, Brasil' },
  'arapongas pr': { lat: -23.4189, lng: -51.4244, label: 'Arapongas, PR, Brasil' },
  'rolandia pr': { lat: -23.3097, lng: -51.3686, label: 'Rolândia, PR, Brasil' },
  'cambe pr': { lat: -23.2758, lng: -51.2778, label: 'Cambé, PR, Brasil' },
  'cornelio procopio pr': { lat: -23.1811, lng: -50.6467, label: 'Cornélio Procópio, PR, Brasil' },
  'jacarezinho pr': { lat: -23.1608, lng: -49.9694, label: 'Jacarezinho, PR, Brasil' },
  'cianorte pr': { lat: -23.6633, lng: -52.6050, label: 'Cianorte, PR, Brasil' },
  'umuarama pr': { lat: -23.7661, lng: -53.3250, label: 'Umuarama, PR, Brasil' },
  'paranavai pr': { lat: -23.0733, lng: -52.4653, label: 'Paranavaí, PR, Brasil' },
  'palotina pr': { lat: -24.2839, lng: -53.8400, label: 'Palotina, PR, Brasil' },
  'marechal candido rondon pr': { lat: -24.5561, lng: -54.0567, label: 'Marechal Cândido Rondon, PR, Brasil' },
  'medianeira pr': { lat: -25.2953, lng: -54.0939, label: 'Medianeira, PR, Brasil' },
  'francisco beltrao pr': { lat: -26.0811, lng: -53.0550, label: 'Francisco Beltrão, PR, Brasil' },
  'pato branco pr': { lat: -26.2286, lng: -52.6706, label: 'Pato Branco, PR, Brasil' },
  'araucaria pr': { lat: -25.5928, lng: -49.4103, label: 'Araucária, PR, Brasil' },
  'sao jose dos pinhais pr': { lat: -25.5347, lng: -49.2064, label: 'São José dos Pinhais, PR, Brasil' },

  'paranaiba ms': { lat: -19.6772, lng: -51.1908, label: 'Paranaíba, MS, Brasil' },
  'cassilandia ms': { lat: -19.1133, lng: -51.7342, label: 'Cassilândia, MS, Brasil' },
  'aparecida do taboado ms': { lat: -20.0867, lng: -51.0936, label: 'Aparecida do Taboado, MS, Brasil' },
  'coxim ms': { lat: -18.5067, lng: -54.7600, label: 'Coxim, MS, Brasil' },
  'sonora ms': { lat: -17.5769, lng: -54.7581, label: 'Sonora, MS, Brasil' },
  'rio brilhante ms': { lat: -21.8019, lng: -54.5464, label: 'Rio Brilhante, MS, Brasil' },
  'caarapo ms': { lat: -22.6342, lng: -54.8222, label: 'Caarapó, MS, Brasil' },
  'bataguassu ms': { lat: -21.7142, lng: -52.4219, label: 'Bataguassu, MS, Brasil' },
  'agua clara ms': { lat: -20.4481, lng: -52.8781, label: 'Água Clara, MS, Brasil' },

  'agua boa mt': { lat: -14.0483, lng: -52.1603, label: 'Água Boa, MT, Brasil' },
  'canarana mt': { lat: -13.5519, lng: -52.2706, label: 'Canarana, MT, Brasil' },
  'nova xavantina mt': { lat: -14.6656, lng: -52.3556, label: 'Nova Xavantina, MT, Brasil' },
  'paranatinga mt': { lat: -14.4317, lng: -54.0511, label: 'Paranatinga, MT, Brasil' },
  'jaciara mt': { lat: -15.9653, lng: -54.9683, label: 'Jaciara, MT, Brasil' },
  'pedra preta mt': { lat: -16.6231, lng: -54.4742, label: 'Pedra Preta, MT, Brasil' },
  'itiquira mt': { lat: -17.2086, lng: -54.1419, label: 'Itiquira, MT, Brasil' },
  'alto garcas mt': { lat: -16.9439, lng: -53.5281, label: 'Alto Garças, MT, Brasil' },
  'alto taquari mt': { lat: -17.8261, lng: -53.2822, label: 'Alto Taquari, MT, Brasil' },
  'colider mt': { lat: -10.8139, lng: -55.4511, label: 'Colíder, MT, Brasil' },
  'pontes e lacerda mt': { lat: -15.2261, lng: -59.3353, label: 'Pontes e Lacerda, MT, Brasil' },

  'santo angelo rs': { lat: -28.2989, lng: -54.2628, label: 'Santo Ângelo, RS, Brasil' },
  'erechim rs': { lat: -27.6344, lng: -52.2739, label: 'Erechim, RS, Brasil' },
  'carazinho rs': { lat: -28.2839, lng: -52.7864, label: 'Carazinho, RS, Brasil' },
  'santa rosa rs': { lat: -27.8708, lng: -54.4814, label: 'Santa Rosa, RS, Brasil' },
  'lajeado rs': { lat: -29.4669, lng: -51.9614, label: 'Lajeado, RS, Brasil' },
  'santa cruz do sul rs': { lat: -29.7175, lng: -52.4258, label: 'Santa Cruz do Sul, RS, Brasil' },
  'criciuma sc': { lat: -28.6775, lng: -49.3697, label: 'Criciúma, SC, Brasil' },
  'lages sc': { lat: -27.8161, lng: -50.3261, label: 'Lages, SC, Brasil' },
  'concordia sc': { lat: -27.2342, lng: -52.0278, label: 'Concórdia, SC, Brasil' },
  'xanxere sc': { lat: -26.8769, lng: -52.4042, label: 'Xanxerê, SC, Brasil' },
  'navegantes sc': { lat: -26.8986, lng: -48.6542, label: 'Navegantes, SC, Brasil' },
  'colinas do tocantins to': { lat: -8.0592, lng: -48.4750, label: 'Colinas do Tocantins, TO, Brasil' },
  'paraiso do tocantins to': { lat: -10.1761, lng: -48.8825, label: 'Paraíso do Tocantins, TO, Brasil' },
  'sao desiderio ba': { lat: -12.3633, lng: -44.9733, label: 'São Desidério, BA, Brasil' },
  'formosa do rio preto ba': { lat: -11.0483, lng: -45.1931, label: 'Formosa do Rio Preto, BA, Brasil' },
  'correntina ba': { lat: -13.3433, lng: -44.6367, label: 'Correntina, BA, Brasil' },
};

// Índice auxiliar por nome de cidade sem UF para busca instantânea quando o texto não inclui UF
const OFFLINE_CITY_BY_NAME_ONLY: Record<string, { lat: number; lng: number }> = (() => {
  const map: Record<string, { lat: number; lng: number }> = {};
  for (const [k, v] of Object.entries(OFFLINE_CITIES)) {
    const parts = k.split(' ');
    if (parts.length >= 2 && parts[parts.length - 1].length === 2) {
      const cityOnly = parts.slice(0, -1).join(' ');
      if (cityOnly && !map[cityOnly]) {
        map[cityOnly] = { lat: v.lat, lng: v.lng };
      }
    }
  }
  return map;
})();

// Cache dinâmico em memória para resultados de APIs externas durante a sessão
const memoryCache: Record<string, GeocodeResult | null> = {};

// Gerenciamento de Promises em trânsito para evitar chamadas duplicadas simultâneas
const pendingPromises: Record<string, Promise<GeocodeResult | null>> = {};

/**
 * Busca coordenada estática ou no cache (memória + localStorage) de forma síncrona
 */
export function getCoordsSync(query: string): { lat: number; lng: number } | null {
  if (!query || !query.trim()) return null;
  const key = normalizeCityKey(query);
  if (!key) return null;

  if (OFFLINE_CITIES[key]) {
    return { lat: OFFLINE_CITIES[key].lat, lng: OFFLINE_CITIES[key].lng };
  }

  // Tenta correspondência sem UF (ex: "rio verde" ou "sao sebastiao do oeste")
  const tokens = key.split(' ');
  const lastToken = tokens[tokens.length - 1];
  const keyWithoutState = tokens.length >= 2 && lastToken.length === 2 ? tokens.slice(0, -1).join(' ') : key;
  if (OFFLINE_CITY_BY_NAME_ONLY[key]) {
    return OFFLINE_CITY_BY_NAME_ONLY[key];
  }
  if (keyWithoutState && OFFLINE_CITY_BY_NAME_ONLY[keyWithoutState]) {
    return OFFLINE_CITY_BY_NAME_ONLY[keyWithoutState];
  }

  if (memoryCache[key]) {
    return { lat: memoryCache[key]!.lat, lng: memoryCache[key]!.lng };
  }

  // Lê também do cache persistente localStorage de forma síncrona
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const lsItem = window.localStorage.getItem(`geocache_${key}`);
      if (lsItem) {
        const parsed: GeocodeResult = JSON.parse(lsItem);
        if (parsed && typeof parsed.lat === 'number' && typeof parsed.lng === 'number') {
          memoryCache[key] = parsed;
          return { lat: parsed.lat, lng: parsed.lng };
        }
      }
    }
  } catch {
    // ignore storage errors
  }

  return null;
}

/**
 * Geocodifica um endereço ou cidade utilizando estratégia multi-tier resiliente
 */
export async function geocodeCity(query: string): Promise<GeocodeResult | null> {
  if (!query || !query.trim()) return null;
  const key = normalizeCityKey(query);

  // 1. Tenta base de dados offline local (0ms, 100% resiliente)
  if (OFFLINE_CITIES[key]) {
    return OFFLINE_CITIES[key];
  }

  // 1.1 Tenta busca parcial na base offline (ex: "uberaba" correspondendo a "uberaba mg")
  const offlineMatchKey = Object.keys(OFFLINE_CITIES).find(
    k => k === key || k.startsWith(key + ' ') || key.startsWith(k + ' ')
  );
  if (offlineMatchKey && OFFLINE_CITIES[offlineMatchKey]) {
    return OFFLINE_CITIES[offlineMatchKey];
  }

  // 2. Cache em memória
  if (memoryCache[key] !== undefined) {
    return memoryCache[key];
  }

  // 3. Cache persistente no LocalStorage do navegador
  try {
    const lsItem = typeof window !== 'undefined' ? localStorage.getItem(`geocache_${key}`) : null;
    if (lsItem) {
      const parsed: GeocodeResult = JSON.parse(lsItem);
      if (parsed && typeof parsed.lat === 'number' && typeof parsed.lng === 'number') {
        memoryCache[key] = parsed;
        return parsed;
      }
    }
  } catch (e) {
    // Ignora erro de localStorage
  }

  // 4. Se já existe uma requisição em andamento para esta mesma query, reaproveita a Promise
  const existingPending = pendingPromises[key];
  if (existingPending) {
    return existingPending;
  }

  // Cria a Promise e registra no gerenciador de requisições pendentes
  const promise = (async (): Promise<GeocodeResult | null> => {
    try {
      const cleanAddress = query.trim().replace(/\s+-\s+Brasil$/i, '').replace(/,\s*Brasil$/i, '');

      // ── TIER A: Photon API (Komoot / OpenStreetMap) ──
      // Altamente confiável, suporte CORS nativo, sem limitação estrita de 1 req/s
      try {
        const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(cleanAddress + ' Brasil')}&limit=3`;
        const resPhoton = await fetch(photonUrl);
        if (resPhoton.ok) {
          const dataPhoton = await resPhoton.json();
          if (dataPhoton && dataPhoton.features && dataPhoton.features.length > 0) {
            // Prioriza resultado com país Brasil ou qualquer resultado válido
            const feature = dataPhoton.features.find(
              (f: any) => f.properties?.country === 'Brasil' || f.properties?.countrycode === 'BR'
            ) || dataPhoton.features[0];

            if (feature?.geometry?.coordinates) {
              const [lon, lat] = feature.geometry.coordinates;
              const label = [
                feature.properties?.name,
                feature.properties?.state,
                feature.properties?.country || 'Brasil'
              ].filter(Boolean).join(', ');

              const result: GeocodeResult = {
                lat: Number(lat),
                lng: Number(lon),
                label: label || query
              };

              saveToCache(key, result);
              return result;
            }
          }
        }
      } catch (errPhoton) {
        console.warn(`Photon geocode falhou para "${query}", tentando Nominatim:`, errPhoton);
      }

      // ── TIER B: Nominatim OSM API (Fallback) ──
      try {
        const nominatimUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(cleanAddress + ', Brasil')}&limit=1&accept-language=pt-br&countrycodes=br`;
        const resNom = await fetch(nominatimUrl, {
          headers: {
            'Accept-Language': 'pt-BR'
          }
        });

        if (resNom.ok) {
          const dataNom = await resNom.json();
          if (dataNom && dataNom.length > 0) {
            const result: GeocodeResult = {
              lat: parseFloat(dataNom[0].lat),
              lng: parseFloat(dataNom[0].lon),
              label: dataNom[0].display_name
            };

            saveToCache(key, result);
            return result;
          }
        }
      } catch (errNom) {
        console.warn(`Nominatim geocode falhou para "${query}":`, errNom);
      }

      // Se nenhum retornou resultado
      memoryCache[key] = null;
      return null;
    } finally {
      delete pendingPromises[key];
    }
  })();

  pendingPromises[key] = promise;
  return promise;
}

/**
 * Salva no cache de memória e LocalStorage
 */
function saveToCache(key: string, result: GeocodeResult) {
  memoryCache[key] = result;
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(`geocache_${key}`, JSON.stringify(result));
    }
  } catch (e) {
    // Ignora erro de cota de localStorage
  }
}

/**
 * Alias compatível para fetchCoordinates
 */
export async function fetchCoordinates(query: string): Promise<GeocodeResult | null> {
  return geocodeCity(query);
}
