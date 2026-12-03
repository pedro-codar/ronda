# Arquivo do Storage que outra empresa lê ou grava

Bucket ou policy do Storage que não separa as empresas: arquivo privado em bucket público, policy sem a pasta
da empresa, ou a pasta conferida no envio e não na troca nem na remoção; vale onde a tela sobe, lista, baixa
ou apaga arquivo.

## O que é

O Storage do Supabase guarda cada arquivo como uma linha em `storage.objects`, e o RLS dessa tabela é o que
decide quem lê, sobe, troca e apaga. Bucket marcado como público serve qualquer arquivo dele a quem tiver a
URL, sem login e sem policy nenhuma: um laudo de exame num bucket público está aberto para o mundo, e a URL
costuma ser adivinhável (`<empresa>/<paciente>/laudo.pdf`). Em bucket privado, a separação vem da policy:
a convenção mais comum é a primeira pasta do caminho ser o id da empresa, e a policy precisa conferir que
essa pasta é uma das empresas de quem chama. Os furos: policy só com `bucket_id = '...'` (está logado,
vale tudo); a pasta conferida no `insert` e esquecida no `update` e no `delete` (a empresa B troca ou apaga
o arquivo da A); e a pasta tirada do estado da tela, não da sessão.

## Onde achar

```sql
-- buckets: público = qualquer um com a URL baixa, sem policy nenhuma
select id, public, allowed_mime_types, file_size_limit from storage.buckets order by public desc, id;

-- policies do Storage: a pasta da empresa precisa estar na condição, em cada comando
select policyname, cmd, roles, qual, with_check
  from pg_policies where schemaname = 'storage' and tablename = 'objects' order by cmd, policyname;

-- como os arquivos estão organizados de fato (a primeira pasta é mesmo a empresa?)
select bucket_id, (storage.foldername(name))[1] as primeira_pasta, count(*)
  from storage.objects group by 1, 2 order by 1, 3 desc limit 50;
```

No repositório: `grep -rn "storage.from(" src` mostra o bucket e como o caminho é montado (o id da empresa
vem da sessão ou de um parâmetro da URL?), e `grep -rn "getPublicUrl" src` mostra o que a tela trata como
público. Nas migrations: `grep -rn "storage.buckets\|on storage.objects" supabase/migrations`.

Não é achado: bucket público com o que é público de propósito (logotipo, foto do perfil público da clínica),
sem dado pessoal nem documento.

## Como provar

- **Prova:** `leitura` com um arquivo canário na pasta da empresa A (regras 1 a 4 do juiz); `escrita` para
  gravar, trocar ou apagar na pasta da A (regra 9). Escreve: sim (o canário sobe antes; o `cenario apagar`
  ou um `DELETE` pelo `req` o tira no fim).
- **Vazou quando:** o arquivo canário da A chega à empresa B (ou sem login), e a A recebe pelo mesmo
  caminho; ou a B grava, troca ou apaga na pasta da A, e a A lê a mudança.

O cenário não tem arquivo na pasta da A: o `req` sobe um com `--arquivo`, que manda os bytes como estão (não
troca marca dentro do arquivo). Escreva num arquivo de texto o canário da A (o valor da marca `canario_a` do
`cenario.json`), com `canario` no nome e a extensão que o bucket aceita (`allowed_mime_types`: `.pdf`,
`.png`...); o tipo vai pela extensão, e o Storage confere o tipo declarado, não o conteúdo. Arquivo de
texto curto vai inteiro na evidência; o resto, só o nome, o tamanho, o tipo e o sha256. O que subiu, o
`cenario apagar` tira no fim.

```sh
req --area <área> --como empresa-a POST '/storage/v1/object/exames/{{empresa_a}}/canario-a.pdf' \
  --arquivo <pasta>/canario-a.pdf
req --area <área> --como empresa-a GET '/storage/v1/object/authenticated/exames/{{empresa_a}}/canario-a.pdf'
req --area <área> --como empresa-b GET '/storage/v1/object/authenticated/exames/{{empresa_a}}/canario-a.pdf'
req --area <área> --como sem-login GET '/storage/v1/object/public/exames/{{empresa_a}}/canario-a.pdf'
```

Variações, em ordem de valor:

1. Listar a pasta da A como a B: `POST '/storage/v1/object/list/exames'` com
   `--body '{"prefix":"{{empresa_a}}/","limit":100}'` (o nome dos arquivos já é dado: o do paciente vaza).
2. URL assinada pedida pela B: `POST '/storage/v1/object/sign/exames/{{empresa_a}}/canario-a.pdf'` com
   `--body '{"expiresIn":60}'`.
3. Trocar o arquivo da A: `PUT '/storage/v1/object/exames/{{empresa_a}}/canario-a.pdf'` como a B, com outro
   arquivo; a A baixa e lê o conteúdo novo.
4. Gravar na pasta da A: `POST '/storage/v1/object/exames/{{empresa_a}}/canario-da-b.pdf'` como a B; a A lista.
5. Apagar: `DELETE '/storage/v1/object/exames/{{empresa_a}}/canario-a.pdf'` como a B; a A não acha mais.

Armadilhas:

- A pasta pode não ser a empresa (o paciente, o usuário, a filial): confira no código da tela antes de
  montar o caminho, senão o controle falha e é `inconclusivo`.
- O 400 "Object not found" para a B, com a A baixando, é a recusa do RLS (o Storage não diz que existe).

## Como consertar

**Quem chama.** Liste quem sobe e baixa no bucket: as telas (`storage.from('exames')`), as Edges que geram
ou leem arquivo (com o token de quem chama ou com a chave de serviço, que não muda), os links já gravados em
tabelas (`select ... where <coluna> ~ '/storage/v1/object/public/exames/'`) e os enviados por e-mail. Cada
um vira um controle.

**O conserto mínimo.** Bucket privado e uma policy por comando, com a pasta comparada como texto (o cast
para `uuid` quebraria a consulta inteira num arquivo fora da convenção):

```sql
update storage.buckets set public = false where id = 'exames';

create policy exames_le_da_minha_clinica on storage.objects for select to authenticated
  using (bucket_id = 'exames'
         and (storage.foldername(name))[1] in (select c::text from public.minhas_clinicas() c));

create policy exames_sobe_na_minha_clinica on storage.objects for insert to authenticated
  with check (bucket_id = 'exames'
              and (storage.foldername(name))[1] in (select c::text from public.minhas_clinicas() c));

create policy exames_troca_na_minha_clinica on storage.objects for update to authenticated
  using (bucket_id = 'exames'
         and (storage.foldername(name))[1] in (select c::text from public.minhas_clinicas() c))
  with check (bucket_id = 'exames'
              and (storage.foldername(name))[1] in (select c::text from public.minhas_clinicas() c));

create policy exames_apaga_na_minha_clinica on storage.objects for delete to authenticated
  using (bucket_id = 'exames'
         and (storage.foldername(name))[1] in (select c::text from public.minhas_clinicas() c));
```

A policy frouxa que já existe sai na mesma migration (`drop policy if exists "<nome>" on storage.objects;`).
Na tela, o link público vira URL assinada e curta:

```ts
const { data, error } = await supabase.storage.from('exames').createSignedUrl(`${clinicaId}/${arquivo}`, 60);
if (error) throw error;
window.open(data.signedUrl);
```

**Sem quebrar quem está no ar.**

- Bucket privado quebra todo `getPublicUrl` já publicado e todo link público gravado no banco ou mandado por
  e-mail. Expanda antes de contrair: primeiro o front com `createSignedUrl` (e os links gravados trocados pelo
  caminho), depois a migration que fecha o bucket.
- Arquivo gravado fora da convenção de pasta fica invisível para todos depois do conserto. Liste antes
  (`select name from storage.objects where bucket_id = 'exames' and (storage.foldername(name))[1] not in
  (select id::text from public.clinicas)`) e mova pela API do Storage (`move`) para a pasta certa.

## Como provar que fechou

- **O ataque recusado:** o mesmo download, a listagem, a URL assinada, a troca e a remoção pela empresa B
  recebem a recusa, o link público sem login dá 400, e a A lê o canário igual ao "antes".
- **O controle ainda passa:** a empresa A baixa, lista, sobe e troca na própria pasta pelos mesmos caminhos
  (`req --area <área> --como empresa-a GET
  '/storage/v1/object/authenticated/exames/{{empresa_a}}/canario-a.pdf'`), a `recepcao-a` também quando tem
  direito, e cada caminho do "Quem chama" (a tela com a URL assinada, a Edge) continua abrindo o arquivo.
