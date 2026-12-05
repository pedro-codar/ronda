# Laboratório do ar: o que está publicado tem o furo?

O roteiro de quando a pessoa pede "confere o que está no ar", "o furo ainda está no ar?", "sobe o laboratório",
"reteste contra o ar", "/ronda lab" ou "configura o laboratório". Siga a ordem, sem pular passo.

`ronda <comando>` abaixo é `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" <comando> --projeto <pasta do projeto>`
(sem `--projeto`, vale a pasta atual).

## O que é, em uma frase

O Ronda sobe um **2º Supabase local** com o **código do commit que está no ar** (as migrations, as funções, as
Edges daquele commit), em portas e com `project_id` próprios, e cria nele o mesmo cenário de teste do
desenvolvimento. Assim a mesma prova (o controle e o ataque, pelo `req`) roda contra o que está publicado,
**sem nunca tocar na produção**: nenhuma URL, chave ou dado do ar entra. O código sai do git local; os dados são
só as duas empresas de teste com os canários.

Por que importa: o desenvolvimento anda à frente do ar. Um furo fechado numa branch (ou já na base) continua
aberto para quem usa o sistema até ser publicado; e um furo novo do desenvolvimento ainda não expõe ninguém.

## 0. Antes de tudo

1. **O perfil.** Sem `.ronda/perfil.json`, siga primeiro o `INICIAR.md` (ele pergunta como saber o que está no
   ar e se o projeto usa o laboratório). Com perfil, rode `ronda perfil ver` e confira duas linhas:
   - `No ar:` como saber o commit publicado: a ponta de uma branch (`"fonte": "branch"`), a tag mais nova de um
     padrão (`"tag"`, `"ref": "v*"`), a primeira linha de um comando local (`"comando"`), ou à mão
     (`"manual"` / `"desconhecido"`: aí o commit vem de `lab subir --commit <commit|tag|branch>`, dito pela
     pessoa);
   - `Laboratório do ar:` tem de dizer "sim". Se diz "não" e a pessoa pediu o laboratório, mude o perfil:
     `"laboratorio": { "usar": true, "deslocamento": 1000 }` (as portas do laboratório são as do `config.toml`
     mais o deslocamento; troque se cair em porta ocupada), marque `"laboratorio": "pessoa"` em `origem` e rode
     `ronda perfil conferir`.
   Com `"desconhecido"` (e sem `--commit`), o `lab subir` sobe a branch de produção que o Ronda descobriu sozinho
   (`ronda producao`), depois do `git fetch` dela: não pergunte o commit à pessoa. Com uma branch ou tag no perfil,
   vale o perfil, como o git local a vê (o `ronda producao` já busca a branch de produção).
2. **O Supabase de desenvolvimento continua de pé.** O laboratório não o substitui; os dois rodam juntos.
3. **As regras.** Leia o `JUIZ.md` antes de julgar qualquer resultado.

## 1. Subir

```sh
ronda lab subir            # o commit do perfil
ronda lab subir --commit <commit|tag|branch>   # quando o perfil não sabe (ou a pessoa diz outro)
```

Ele diz o commit e de onde veio, tira o código para uma pasta temporária fora do projeto (o projeto, o índice
e a branch não mudam), troca o `project_id` e as portas da cópia, roda o `supabase start` dela (as migrations
daquele commit) e cria e confere o cenário. Demora de 1 a alguns minutos: rode em segundo plano se puder.

- **Saída 0:** de pé, com o cenário conferido.
- **Cenário com problema** (saída 1, "ATENÇÃO, cenário"): o código do ar não tem algo que o cenário de hoje
  usa (uma tabela nova, uma coluna). Diga isso à pessoa: as tabelas com canário que falharam não provam
  "protegido" no ar. O resto segue.
- **Porta ocupada, perfil sem laboratório, ar que andou:** a mensagem diz o que fazer. Não contorne a trava.

`ronda lab situacao` diz a qualquer hora o commit do laboratório, se está de pé, se **o ar andou** desde que ele
subiu (aí: `lab parar` e `lab subir`) e os achados no ar.

## 2. Provar contra o ar

**Todo comando com `--lab` fala com o laboratório**; sem `--lab`, com o desenvolvimento. Vale para `mapa`,
`descobrir`, `varredura`, `req`, `canal`, `cenario`, `token`, `exclusivo`, `achado` e `fechar`. O `conserto` e a
`situacao` não têm `--lab`: o conserto se prova no desenvolvimento, e a página é uma só.

As evidências do ar ficam em `.ronda/dados/laboratorio/evidencias/` (o número recomeça lá: cite sempre dizendo
que é do ar). Os achados, os registros das rodadas e os relatórios são os mesmos do projeto.

### 2.1 Os achados que já existem: `lab reteste`

```sh
ronda lab reteste            # todos os achados (menos os aceitos)
ronda lab reteste F-001 F-003
```

Para cada achado, ele refaz contra o ar a prova da rodada em que o achado vazou (o mesmo controle, o mesmo
ataque e, na escrita, o desfazer, com a mesma conta) e escreve o **rascunho da rodada do ar** de cada área em
`.ronda/dados/laboratorio/evidencias/<área>/<dia>/_rodada.json`, com os sinais lado a lado (HTTP antes → depois,
canário mantido ou sumido). Você então:

1. julga cada resultado pelo juiz e preenche `verdict` (`vazou` ou `protegido`; `inconclusivo` com o `why`
   quando o controle não passou no ar) e `why`. O sinal ajuda; o veredito é seu;
2. o que o motor não refez (ele lista: upload de arquivo, lote numa Edge, evidência que sumiu) você refaz pelo
   `req --lab` e põe o id no rascunho;
3. escreve o relatório que o rascunho cita (`<dia>-ar-<área>.md`, em `.ronda/dados/relatorios/`) com as seções
   de sempre, dizendo no Resumo o commit do ar;
4. fecha: `ronda fechar --lab --area <área>`.

### 2.2 O que o ar tem e o desenvolvimento não: a inspeção com `--lab`

O reteste só cobre o que já é achado. Um furo que o desenvolvimento já fechou (e por isso nunca virou achado)
pode estar vivo no ar. Quando a pessoa pede para "conferir o que está no ar", **inspecione as áreas no ar**
também: siga o `INSPECIONAR.md` inteiro com `--lab` em todo comando (`exclusivo pegar --lab`, `descobrir --lab`
antes do primeiro `mapa --lab`, `varredura --lab`, `req --lab`, `achado novo --lab` para o vazou sem achado,
`fechar --lab`). Na mesma área e no mesmo dia do reteste, junte os resultados no mesmo `_rodada.json` do ar.

Boa ordem, quando a pessoa quer saber o que está exposto: **o ar primeiro, depois o desenvolvimento**. O achado
que nasce no ar e que a rodada do desenvolvimento recusa (o mesmo alvo e o mesmo atacante) fecha no código pelo
reteste de sempre, e o painel diz "fechado no código, mas ainda no ar".

## 3. O que o `fechar --lab` grava

O `fechar --lab` confere a rodada como o `fechar` de sempre (todo vazou vira achado; o achado diz o perigo) e
grava, em cada achado com resultado na rodada, o **"no ar"**: vazou (com o commit e desde quando o Ronda o vê
vazar) ou o ar recusa. **O estado do achado não muda**: aberto, corrigido e fechado são do código.

| No código | No ar | O que o painel diz |
| --- | --- | --- |
| aberto | vazou | "No código e no ar desde <commit>." |
| aberto, nascido no ar | vazou | "Está no ar desde <commit>; no código de desenvolvimento ainda não foi testado." |
| aberto | recusa | "Só no código de desenvolvimento: o que está no ar recusa." |
| corrigido | vazou | "Corrigido numa branch, mas ainda no ar." |
| fechado | vazou | "Fechado no código, mas ainda no ar: falta publicar." (conta como exposto no topo) |
| fechado | recusa | "Fechado no código e fora do ar." |
| qualquer | nunca testado | "No ar: ainda não testado no laboratório." (só quando o perfil usa o laboratório) |

**A decisão sobre `fechado`.** O reteste contra o ar **não** é o caminho para `fechado`. `fechado` continua sendo
o que o Ronda controla e prova no código: o mesmo ataque recusado no desenvolvimento, com o conserto já na base.
Publicar é decisão e ritmo de quem cuida do projeto, fora do Ronda; se `fechado` esperasse o ar, o achado ficaria
semanas "corrigido" sem nada para o Ronda fazer, e um projeto sem laboratório nunca fecharia nada. Por isso o ar
é um eixo à parte: o achado fechado que o laboratório ainda vê vazar **continua contando como exposto** no
"estou seguro?" do painel, até um `fechar --lab` com o ar recusando. Quando os dois dizem que acabou, acabou.

## 4. Derrubar

```sh
ronda lab parar
```

Para só o Supabase da cópia (pelo `project_id` dela; recusa se o estado apontar para o do desenvolvimento),
confere no Docker que não sobrou contêiner nem volume, apaga a cópia do código e o que era do laboratório (os
logins guardados, as contas novas, a varredura). **As evidências do ar ficam**: os achados apontam para elas.
O Supabase de desenvolvimento não é tocado. Derrube quando terminar, ou quando o ar andar.

## 5. O que contar à pessoa

Numa mensagem só: o commit do ar (e de onde veio), os achados que **estão no ar** (do mais perigoso ao menos,
cada um com o "onde" do painel), os que o ar já recusa, os que ficaram sem teste no ar e por quê, e se o
laboratório ficou de pé ou foi derrubado. Termine com `ronda situacao --abrir`.
