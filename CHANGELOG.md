# Changelog

Todas as mudanças notáveis deste projeto serão documentadas aqui.

## [2.1.0] — Release de segurança (paridade com a Baileys v7.0.2) + addons descriptografados no recebimento

**Atualize assim que puder.** Traz as correções da release de segurança v7.0.2 da Baileys
oficial (MIT, WhiskeySockets) e corrige uma falha **crítica exclusiva deste pacote**.
Sem mudança de API que quebre código.

### Segurança
- **Crítico (só deste pacote): `Curve.verify` sempre devolvia `true`.** O resultado da
  verificação de assinatura era ignorado, então o certificado Noise do servidor e a assinatura
  ADV da conta nunca eram verificados de verdade. Agora devolve o resultado real.
- **GHSA-xq6x-f65q-gm4j (alto) — cadeia de certificados Noise.** Novo
  `verifyNoiseCertificateChain` (WAVerifyChainCertificateWA6): intermediário emitido e
  assinado pela raiz do WhatsApp, folha emitida e assinada pelo intermediário, e a chave da
  folha igual à chave estática do servidor neste handshake. Qualquer falha encerra com 400.
  Servidores mock de teste: `noiseCertificateRoot: { publicKey, serial? }` no config.
- **GHSA-mchp-4q3r-rw7m (alto) — retry receipt reenviando mensagem recebida como própria.**
  Mensagens recebidas não entram mais no cache de reenvio (só as enviadas por nós).
- **GHSA-mpch-h3qj-2v56 (alto) — crashes remotos.** Cada handler de stanza roda isolado: uma
  exceção (síncrona ou assíncrona) é logada e não derruba o processo nem os outros handlers
  (`captureRejections` + `onListenerError`). `chatstate` sem filhos não lança mais. Downloads
  usam `pipeline()`, então uma conexão que cai no meio vira erro tratável, não
  `uncaughtException`.
- **GHSA-j837-5w38-8ccf (médio) — host de mídia escolhido pelo remetente.** Vale só para mídia
  **recebida** — enviar mídia por URL (`{ image: { url } }`) continua igual, com qualquer URL. Downloads só vão
  para `https://*.whatsapp.net` (`isWhatsAppMediaHost`); `directPath` precisa ser um caminho
  simples (`@host`, `//host`, `.host` são recusados); redirects são seguidos manualmente e só
  para hosts de mídia; o MAC é verificado (HMAC) também no caminho clássico de arquivo
  inteiro — `skipMacVerification: true` desliga, se for mesmo necessário.
- **GHSA-cwvh-p3gm-x27q (médio) — SSRF no preview de link.** Novo `Addon/safe-fetch.js`
  (`fetchPublicResource`, `assertPublicHttpUrl`): só http(s) e só endereços públicos, checado
  antes da requisição, em cada redirect **e** na hora do connect (sem DNS rebinding); headers
  não básicos só vão para a origem original; limite de bytes. `getUrlInfo` e
  `getLinkPreview` usam esse caminho. Resposta que não é HTML devolve só `{ url }`; imagem de
  preview que falha mantém o preview de texto.
- **GHSA-6v5f-rv4q-qmqr (baixo) — path escape no Windows.** `groupId` de SKDM validado
  (`SENDER_KEY_GROUP_ID`) e `\` trocado em `fixFileName` no auth multi-file.
- GHSA-qvv5-jq5g-4cgg (crítico, protocolMessage só-do-próprio-usuário falsificado) já estava
  corrigido neste pacote.
- **Não se aplica:** o vazamento de chaves de sessão nos logs do libsignal 6.0.0
  (GHSA-26m9-5cgg-jg63). A camada Signal daqui é um port próprio em TypeScript
  (`lib/Transport`) e nunca loga entradas de sessão.

### Adicionado — addons de mensagem descriptografados no recebimento
- Port do `decryptMessageAddon` oficial (`lib/Utils/message-addon.js`) e de
  `messageSecretCrypto` (HKDF-SHA256 + AES-256-GCM em `node:crypto`). Nunca lança: falhas
  voltam com `reason` (`parent-missing`, `secret-missing`, `decrypt-failed`,
  `sender-mismatch`, `outside-edit-window`, ...).
- Tenta todas as formas LID/PN dos dois autores, na ordem do WA Web, então **votos de
  enquete em chats endereçados por LID passam a descriptografar**.
- Eventos emitidos:
  - voto de enquete → `messages.update` com `pollUpdates` (o README já documentava, mas o
    código nunca emitia);
  - reação criptografada → `messages.reaction`;
  - resposta de evento → `messages.update` com `eventResponses`;
  - edição criptografada (mensagem / evento / enquete) → `messages.update` com
    `editedMessage`, recusada se o autor não for o da mensagem original ou se estiver fora da
    janela de 20 min;
  - comentário criptografado → `messages.upsert` com `commentMetadata`;
  - nova opção de enquete → só log de debug.
- **Respostas da Meta AI (`<enc type="msmsg">`) são descriptografadas** e emitidas como
  mensagem normal, em vez de ignoradas. Sem o segredo da mensagem original → NACK 495
  (`MissingMessageSecret`), como o WA Web.
- Tudo depende de `getMessage` no config devolver a mensagem original (com
  `messageContextInfo.messageSecret`).
- Exportados: `decryptMessageAddon`, `getMessageAddonEnvelope`, `getMessageAddonKind`,
  `buildAddonJidCandidates`, `makeAddonParentLookup`, `getMessageSecret`,
  `toMessageSecretBytes`, `messageSecretCrypto`, `verifyNoiseCertificateChain`,
  `isWhatsAppMediaHost`, `assertPublicHttpUrl` (+ tipos `.d.ts`).

### Corrigido
- O build CJS não tinha `Utils/media-crypto-stream.js` (desde a 1.6.0), então o download
  em streaming falhava no `require`. Agora está incluído.

### Testes
- `tests/security-addon-test.mjs`: 69 checagens, rodadas em ESM e em CJS. Cobrem cada
  correção acima, os 12 vetores KAT oficiais (`tests/fixtures/message-secret-kat.json`) e o
  fluxo de recebimento ponta a ponta (voto LID, reação, resposta de evento, edição, autor
  falso, payload adulterado, Meta AI). Todas as checagens de segurança falham contra o
  código da 2.0.0.
- `tests/media-download-verify-test.mjs` atualizado para os hosts `*.whatsapp.net` (+ caso 4b).
- Os dois entraram no `npm test`; novo `npm run test:security`.

## [2.0.0] — Paridade com a Baileys 7.1.0: ciclo de vida, transações por registro, auth state mais rígido

Port das mudanças da [Baileys 7.1.0](https://baileys.wiki/pt-BR/migration/v7-1-0) (MIT,
WhiskeySockets) para o core em TypeScript puro deste pacote. **Não** foram trazidos o
libsignal/core em Rust, o monorepo pnpm nem o `protococktail` — eles contrariam a proposta
"zero WASM / zero dependência nativa" do pacote.

### ⚠️ Mudanças que quebram compatibilidade
Versão major porque três comportamentos mudaram (guia com exemplos antes/depois no README,
seção "Upgrading to 2.0.0"). Quem usa `^1.x` não recebe a atualização automaticamente.
1. **`sock.query()` em timeout lança** erro **408** (`DisconnectReason.timedOut`) em vez de
   devolver `undefined`; id de query ainda pendente reutilizado lança **409**.
2. **Arquivo de auth corrompido lança `AuthFileCorruptError`** (multi-file e single-file) em
   vez de começar uma sessão nova sem aviso (que parecia um logout aleatório).
3. **`messageMutex` / `receiptMutex` / `appStatePatchMutex` são por chave.** Sem chave ainda
   funciona (trava tudo, como antes) e emite `BAILEYS_UNKEYED_MUTEX`.

Todo o resto é opcional: `autoConnect` continua `true` por padrão e o modo clássico se
comporta como na 1.x.

### Adicionado
- **Ciclo de vida da conexão** com `autoConnect: false`: criar o socket não conecta;
  `sock.connect()` (resolve ao logar), `sock.disconnect()` (desconecta sem destruir),
  `sock.destroy()` (libera caches, listeners e memória) e `sock.status`
  (`idle | connecting | open | closing | reconnecting | closed | destroyed`).
  Reconexão automática em timeouts/quedas triviais com `defaultReconnectPolicy`
  (515 → na hora; 401/403/440/411 → para; backoff 1s→30s + jitter), `reconnect: false`
  ou política própria `(ctx) => ms | false`. Mesmo desenho da Baileys oficial: **um único
  socket** por toda a vida — cada reconexão faz um handshake novo (chaves noise novas,
  WebSocket novo por baixo de `sock.ws`), enquanto `sock`, `sock.ev`, `sock.ws`, caches
  (`userDevicesCache`, `msgRetryCounterCache`, `callOfferCache`, `placeholderResendCache`),
  a camada de transações e os listeners continuam os mesmos objetos. Sem Proxy, sem
  recriar camadas. `autoConnect` continua `true` por padrão (zero quebra).
- `registerConnectionEndHandler(fn)`: roda a cada fim de conexão (estado por conexão —
  sync inicial, `privacySettings`, `media_conn`, recibos ativos — é zerado aqui);
  `registerSocketEndHandler(fn)` passa a rodar só quando o socket é destruído.
- Proteção contra corridas que a oficial não tem: cada conexão tem um id, e falhas
  atrasadas de uma conexão já encerrada (handshake, pareamento, login) não derrubam a
  seguinte; `disconnect()` seguido de `connect()` imediato reconecta corretamente.
- A decisão de reconectar é tomada **antes** do evento `close`: dentro do listener,
  `sock.status` já é `'reconnecting'` (ou `'closed'` quando não vai reconectar) — na
  oficial ainda aparece `'closed'` nesse momento.
- `lastDisconnect.initiatedBy`: `'local' | 'server' | 'transport'` em todo evento de close.
- `sock.status` / `sock.getStatus()` também no modo clássico; `sock.user` agora é sempre ao vivo.
- **`keys.transactWith({ records: [{ type, id }] }, work)`**: locks por registro, adquiridos
  em ordem determinística (sem deadlock entre escopos sobrepostos). Transações aninhadas
  só pegam os locks que o escopo externo ainda não tem (antes ignoravam qualquer lock novo).
  Escritas de tarefas "soltas" após o fim da transação são descartadas.
- **`keys.list(type)`, `keys.listIds(type)`, `keys.clear(type?)`** em multi-file, single-file
  e SQLite (no SQLite via cursor, sem carregar a tabela inteira).
- **`migrateAuthState({ from, to })`**: copia creds + todas as chaves entre storages sem
  parear de novo, com contagem por tipo, verificação e retomada segura (`skipExisting`).
- `AuthFileCorruptError`, `SIGNAL_DATA_TYPES`, `makeKeyedMutex`, `makeLockManager`,
  `defaultReconnectPolicy`, `TRANSACTION_CAPABLE` exportados.
- Tipos: `SocketStatus`, `DisconnectInitiator`, `ReconnectContext`, `ReconnectPolicy`,
  `TransactionScope`, `RecordRef`, `MigrateAuthStateResult`.

### Corrigido
- Bug herdado da 1.6.0: quando o remetente reenviava um `pkmsg` de uma sessão já existente,
  `removePreKey(undefined)` era chamado (`preKeyId !== null` em vez de `!= null`) — um aviso
  "Skipping deletion of non-existent pre-key: undefined" e uma leitura inútil no store a cada
  reenvio. Achado no teste real contra o WhatsApp.
- Bug herdado da 1.6.0: ao encerrar o socket chamava `messageRetryManager.flushAll()`
  (que não existe) — gerava log de erro e não limpava o cache de retentativas. Agora `clear()`.

### Alterado
- **`sock.query()` em timeout agora lança** erro Boom-compatível **408**
  (`DisconnectReason.timedOut`) em vez de devolver `undefined`; reutilizar o id de uma
  query ainda pendente lança **409**.
- **`messageMutex`, `receiptMutex` e `appStatePatchMutex` agora são por chave** (chat /
  coleção): chats diferentes processam em paralelo, o mesmo chat continua em ordem. Chamada
  sem chave ainda funciona (trava tudo) e emite `BAILEYS_UNKEYED_MUTEX` uma vez.
- **Arquivo de auth corrompido lança `AuthFileCorruptError`** (multi-file e single-file) em
  vez de iniciar uma sessão nova sem aviso. Toda escrita guarda a versão anterior em `.bak`,
  usada automaticamente na recuperação. Apagar uma chave remove também `.bak`/`.tmp`.
  Multi-file aceita `{ corruptKeys: 'quarantine' }` para arquivos de chave.
- Eventos ainda em buffer são liberados antes do evento de `close` (não se perdem mais).

### Descontinuado
- `useMultiFileAuthState` para produção (`BAILEYS_MULTI_FILE_AUTH_STATE`) — use
  `useSqliteAuthState` + `migrateAuthState`.
- `keys.transaction(work, key)` — use `keys.transactWith`.
- Avisos saem uma vez cada; `BAILEYS_SILENCE_DEPRECATIONS=1` silencia.

### Testes
- Nova suíte `tests/v7-1-parity-test.mjs` (86 checks; 83 + 1 skip sem driver SQLite):
  mutex por chave, lock manager, `transactWith`, `.bak`/`AuthFileCorruptError`,
  `list`/`listIds`/`clear` nos 3 storages, `migrateAuthState` (multi-file → SQLite),
  408/409 e ciclo de vida completo contra um servidor WebSocket local — incluindo mesmo `ws`
  entre reconexões, sem vazamento de listeners, chaves noise novas por conexão, handlers por
  conexão × por socket, corrida disconnect→connect e logout que nunca reconecta. ESM e CJS.
- Teste real contra os servidores do WhatsApp (pareamento por código): 515 pós-pareamento
  reconectando em 0 ms, `disconnect()`/`connect()` (~0,7 s), queda de rede (1006) com
  reconexão automática (~1,7 s), `migrateAuthState` multi-file → SQLite logando sem parear
  de novo, `logout()` (401) sem reconexão.
- Suítes anteriores continuam verdes.

## [1.6.0] — Mídia em streaming (pipeline Zapo): RAM O(1) e MAC verificado

### Adicionado
- **Port do pipeline de mídia da Zapo (WhatsApp Web)**: `WaMediaCrypto` com
  `encryptBytes` / `encryptStream` / `decryptStream` em `media-crypto-stream.js`.
  Wire-format 100% idêntico ao anterior (ciphertext byte-a-byte igual, verificado
  por teste) — upgrade seguro para sessões existentes.
- **Upload fast-path (Buffer/data-URL)**: mídia em RAM é encriptada e enviada
  direto — **zero tmpfiles** no caso mais comum de bot (sticker, imagem, voz).
  Caminho de arquivo/stream/URL continua com tmpfile (a URL de upload embute o
  `fileEncSha256` antes do body começar — até a Zapo stageia nesses casos).
- **Download "verify late"**: `downloadContentFromMessage` agora descripta
  chunk-a-chunk e **verifica MAC + hashes SHA-256 ao fim do stream**
  (`stream.verify`). Antes o MAC não era verificado no download (herança da
  Baileys original). RAM plana: 100MB de vídeo = poucos MB de heap.
- Downloads adulterados/truncados são rejeitados no fim do stream (MAC mismatch).
- Modo legado disponível: `{ verifyMac: false }`.

### Testes
- 26 novos checks (`media-stream-test`, `media-fastpath-test`,
  `media-download-verify-test`): wire-format parity, roundtrip, tamper MAC,
  truncamento, heap flat com 100MB, upload sem tocar o disco.
- Suite completa: **281 checks verdes** (255 anteriores + 26 novos).

## [1.5.1] — Fix: todas as âncoras do README

### Corrigido
- **96/96 âncoras internas do README validadas contra o `github-slugger` oficial**
  (antes: 45+ quebradas). O caso clássico: `#sticker-pack` não levava a lugar
  nenhum porque o heading real (`🎨 Sticker pack`) gera a âncora
  `#-sticker-pack` — o emoji some mas deixa o hífen. Também corrigidos os
  links do nav superior (3 com hífen invertido) e dois headings com emoji +
  variation selector (U+FE0F, invisível e mantido pelo GitHub:
  `#️-modifying-messages`, `#️-image-processing`) e em-dashes que viram hífen
  duplo (`usemultifileauthstatefolder--json-folder`).
- **Correção aplicada no gerador também**: script `fix_readme_anchors_official.js`
  deixa de ser um fix pontual — passa a ser a verificação padrão antes de publicar.

## [1.5.0] — Usernames, bots/Meta-AI e diretório de canais (paridade zapo-js)

### Adicionado
- **API de usernames** (`Socket/username.js`, ESM+CJS): validação local completa com
  as regras do WhatsApp Web na ordem exata (`validateUsernameLocally` → `INVALID_CHARACTER`,
  `INVALID_LENGTH`, `INVALID_NO_LETTERS`, `INVALID_PERIODS`, `INVALID_WWW_PREFIX`,
  `INVALID_DOMAIN_SUFFIX`, `INVALID_WORD`), helpers de handle (`parseUsernameHandle`,
  `splitUsernameHandle`, `normalizeUsername`, `isUsernameKey`) e as operações de socket:
  `getUsernames` (usync batchado), `resolveUsername` (resolve `@handle` → LID, com
  `usernameKey` de recuperação), `getOwnUsername`, `setUsername` (com `reserved`/
  `sessionId`/`source`), `deleteUsername`, `checkUsernameAvailability` (com sugestões
  do servidor) e `setUsernameKey` (PIN de 4 dígitos). MEX docIds portados:
  `GetUsername=25347099718279209`, `SetUsername=25757341163897635`,
  `UsernameAvailability=26122779627399568`, `SetUsernameKey=9749436995157074`.
- **API de bots/Meta-AI** (`Socket/bots.js`, ESM+CJS): `listBots` (IQ `xmlns=bot v=2`
  com seções, default e persona_id), `getBotProfile` (usync com protocolo de perfil já
  existente), `sendBotPrompt` com os dois caminhos do WhatsApp Web — **direto** (JID
  `@bot` → thread `AI_THREAD` com `aiThreadId` reutilizável + 15 capabilities
  rich-response + `botThreadInfo`) e **mention** (grupo/chat com `botJid`; envelope
  `botInvokeMessage` com `bloksVersioningId` e sem persona/thread, como o Meta AI
  exige) — e `decryptBotChunk` (HKDF `Bot Message` 32B → chave por `saltId+target+author`,
  AES-GCM com AAD `saltId+author`). Constantes: `BOT_KNOWN_JIDS` (`META_AI_PN`,
  `META_AI_FBID`, `MANUS_FBID`, `HATCH_FBID`, sidechats), `BLOKS_VERSIONING_ID`,
  `BOT_DEFAULT_CAPABILITIES`, `resolveBotFbidJid`.
- **Diretório de canais** (6 operações MEX no `newsletter.js`, ESM+CJS):
  `newsletterDirectorySearch` (texto/categorias com cursor de paginação),
  `newsletterRecommended` (por país), `newsletterSimilar` (canais parecidos),
  `newsletterDirectoryList` (por view/país/categoria), `newsletterDirectoryCategoriesPreview`
  (carrossel de categorias) e `newsletterDehydratedMetadata` (metadata leve por JID
  ou invite para link-preview) + `newsletterIsDomainPreviewable`. MEX docIds portados:
  search `26301059626252132`, list `26125047313831973`, categories `35266481849605779`,
  recommended `25806748772361516`, similar `26217043484590756`, dehydrated `26944199458535748`,
  domain-previewable `9849510985088294`.
- **`USyncBotProfileProtocol` e `UsyncLIDProtocol` agora re-exportados** do
  `WAUSync/Protocols/index.js` (existiam, mas não eram exportados publicamente).

### Testes
- Suíte nova `tests/username-bots-directory-test.mjs` com **94 verificações**
  (validação local regra a regra, handles, docIds, wire IQ mockado, round-trip de
  crypto de chunk, paths direto/mention do bot, paridade ESM↔CJS). Total do projeto:
  **255 verificações verdes**.

## [1.4.0] — Sticker packs completos, áudio nativo, hardening de memória e README nível premium

### Corrigido
- **Sticker pack com o exemplo oficial do README crashava**: as entradas documentadas
  como `{ sticker, emoji }` eram rejeitadas (`Invalid media input`), porque o código
  interno só entendia `{ data, emojis }`. `prepareStickerPackMessage` agora normaliza
  ambas as grafias e valida item a item (`Sticker at index N is missing its media`).
- **Figurinha com som montava o payload com `$unknowns` manuais**: o proto deste fork
  já declara `StickerMessage.audioMessage` (campo 26) e `Message.audioStickerMessage`
  (campo 134). `buildAudioStickerPayload` agora usa os campos nativos — os bytes no
  wire são idênticos, sem empacotamento manual de varint frágil. Envelopes legados
  (campo como unknowns) continuam legíveis pelos detectores.
- **Vazamento de memória no índice de retry (`messageKeyIndex`)**: o
  `MessageRetryManager` registrava um callback `dispose` no `createCache`, mas o cache
  ignorava silenciosamente essa opção — o índice complementar crescia sem teto pelo
  tempo de vida do socket. `createCache` agora honra `dispose` em **todos** os caminhos
  de saída (eviction LRU, expiração TTL, `del`, `flushAll`), com try/catch para nunca
  derrubar o socket com um callback defeituoso.

### Melhorado (memória e performance — benchmark zapo-js 1.12.2)
- **Teto LRU em 20 caches internos** que até agora só tinham TTL: `migratedSessionCache`
  (2048), `mappingCache` PN↔LID (4096), `userDevicesCache` (4096), signal key store
  (2048), `sessionRecreateHistory`/`retryCounters` (1024), `msgRetryCache` (2048),
  `callOfferCache` (256), debounces de identidade (1024) e placeholder resend (1024).
  Em contas com 100k+ contatos, o footprint de RAM agora é previsível em vez de crescer
  até o TTL expirar — uma instância grande deixa de reter dezenas de milhares de
  entradas vivas.

### Adicionado
- **Envio de sticker pack para canais** (`@newsletter`) documentado e testado
  end-to-end (caminho de upload raw de newsletter).
- **Seção de sticker pack ampliada no README**: formatos de entrada, conversão
  automática de PNG/JPEG para WebP, envio para canal e nota honesta sobre áudio
  dentro de packs (o schema do WhatsApp Web não tem campo de áudio nos stickers do
  pack — enviamos apenas o que renderiza em dispositivos reais).
- **README renovado em estilo premium**: capa centralizada com badges shields,
  navegação rápida, tabela de features com emoji, headers com emoji e TOC regenerado
  com âncoras GitHub válidas (82 entradas, 0 quebradas).

### Testes
- Suíte expandida de 77 para **161 verificações verdes** (ESM + CJS): pack em formato
  README, round-trip proto do pack inteiro, guards de validação (item sem mídia, pack
  vazio, sem cover, limite de 60), pack para canal, figurinha com som com campos
  nativos (round-trip + bytes de wire tag 0xD2 0x01 / 0xB2 0x08), compatibilidade
  com envelopes legados e **9 verificações novas de `dispose`** (eviction, del,
  flushAll, expiração, callback que lança, e o mesmo no build CJS).

## [1.3.0] — Auditoria profunda, hardening e paridade de recursos

### Corrigido

**Carousel / mensagens interativas**
- `TypeError: Cannot convert undefined or null to object` no exemplo oficial de
  carousel: cards com `body` (formato do README) não criavam `carouselCard.header`,
  e o merge de mídia fazia `Object.assign(undefined, …)`. `body` agora é tratado
  como sinônimo de `caption`; o header é sempre inicializado antes de qualquer merge.
- Payload somente interativo (`cards`/`nativeFlow` sem mídia própria no nível da
  mensagem) caía no pipeline de mídia e falhava com `Invalid media type`. Agora é
  desviado para a montagem interativa direta.
- Cards sem `nativeFlow` passavam o card inteiro como objeto de botões (funcionava
  por coincidência de chave). Agora o array de botões é passado corretamente e a
  ausência de botões é validada.
- Falha de upload de mídia de card era engolida (`.catch(() => ({}))`) e virava
  header vazio; agora encapsula a causa com `Failed to prepare media for carousel card`.
- `hasValidCarouselHeader` não aceitava `documentMessage` como header de card;
  cards com documento eram rejeitados indevidamente.
- Validação de entrada do carousel: cards vazio/não-array, limite de 10 cards e
  card sem mídia retornam `HttpError` 400 com mensagem específica.

**Mensagens em geral**
- `invoiceNote`: o campo `token` enviava o **código-fonte da função**
  `generateMessageIDV2` serializado como string; agora é um id `3EB0…` real.
- `generateForwardMessageContent` com conteúdo vazio/parcial (ex.: mensagem só
  com metadados) lançava `TypeError` ao escrever em `undefined`; agora
  `HttpError('no forwardable content in message')`.
- `extensionForMediaMessage({})` lançava `TypeError` (mimetype lido de
  `undefined`); agora `HttpError` com mensagem clara.

**Sticker reactions**
- Sticker animado gravava arquivo temporário e passava o **caminho como string**
  para `prepareWAMessageMedia`; `getStream` fazia `'stream' in <string>` →
  `TypeError`. `baseNode` agora unifica a origem: `Buffer` direto, qualquer outro
  valor embrulhado como `{ url }` (lógica `Buffer.isBuffer(mediaInput) ? mediaInput : { url: mediaInput }`).
- `{ url: './sticker.webp' }` com caminho local era enviado a `fetch()` →
  `ERR_INVALID_URL`. Caminhos locais agora são lidos do disco.
- `hkdfSync` cru devolve `ArrayBuffer` em Node moderno; `.subarray` explodia e o
  `catch` engolia — o `firstFrameSidecar` nunca era computado (afetava também
  figurinhas com som). Corrigido em `sticker-reaction` e `audio-sticker`.
- `extractFirstFrameLength` avançava o cursor **antes** do retorno: devolvia o
  fim do chunk ANMF em vez do comprimento do primeiro frame; a condição
  `firstFrameLen < buffer.length` quase nunca passava. Corrigido.
- `firstFrameLength`/`firstFrameSidecar` atribuídos **depois** da conversão proto
  eram descartados no `Message.encode` seguinte (a figurinha seguia sem metadados
  de frame). Agora viajam no input do pipeline e sobrevivem ao round-trip.

**Mídia**
- `getStream` endurecido: aceita `Buffer`, stream, `{ url }` (data:, http(s) e
  caminho local) e **string de caminho de arquivo**; entrada inválida retorna
  `HttpError` 400 em vez de `TypeError` opaco.

### Adicionado
- Suíte de testes automatizados `tests/carousel-sticker-test.mjs` (77 verificações,
  builds ESM + CJS, sem rede e sem dependências externas) cobrindo: exemplo
  oficial do carousel verbatim, cards caption/body, mídias image/video/document,
  erros de validação, `prepareNativeFlowButtons` defensivo, todos os formatos de
  sticker (Buffer, path, `{ url }`, URL remota, nó já upado), sticker animado com
  round-trip proto de `firstFrameLength`/`firstFrameSidecar`, `sendStickerReaction`
  end-to-end com sock mock e regressões do 1.2.1.
- Scripts npm: `npm test` (suítes completas), `test:carousel`, `test:addon`,
  `test:chat-theme`.
- Tipagens dos métodos de chat-theme no socket (`setChatTheme`,
  `setChatThemeColor`, `setChatWallpaper`, `setGroupWallpaper`,
  `setAnimatedWallpaper`, `clearChatTheme`, `resetGroupWallpaper`) — existiam no
  runtime sem declaração no `index.d.ts`.
- Exemplos de README para `setGroupWallpaper` e `resetGroupWallpaper`.

## [1.2.2] — Correções de carousel e sticker reaction

- Correção do crash `Object.assign` do carousel (header indefinido com cards
  `body`), guard de payload somente interativo, validação de cards e erro claro
  para falha de mídia.
- Correção do sticker reaction: `baseNode` com `{ url }` uniforme, `getStream`
  aceitando string de caminho, `hkdfSync` embrulhado em `Buffer`,
  `extractFirstFrameLength` corrigido, campos de frame no input do pipeline e
  `{ url }` local lido do disco.
- Testes `tests/carousel-sticker-test.mjs` (69 verificações ESM + CJS).
