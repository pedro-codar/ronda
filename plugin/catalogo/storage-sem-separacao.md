# O arquivo de um cliente fica ao alcance de outro

Arquivo guardado (laudo, contrato, foto, nota) que outra empresa, ou quem não tem login, lê, troca ou apaga:
pasta pública, regra sem a empresa, ou a empresa conferida no envio e esquecida no resto; vale onde a tela
sobe, lista, baixa ou apaga arquivo.

## O que é

Arquivo costuma ficar fora do banco, num serviço de armazenamento, e ganha regras próprias, escritas à parte
das regras das tabelas. É ali que a separação entre clientes escorrega. A pasta marcada como pública serve
qualquer arquivo a quem tiver o endereço, sem login: um laudo de exame numa pasta pública está aberto para o
mundo, e o endereço costuma ser adivinhável (`<empresa>/<paciente>/laudo.pdf`). Na pasta privada, a
separação depende de a regra conferir que o caminho do arquivo é de uma empresa de quem pede, em cada
operação: ler, listar, subir, trocar, apagar e gerar link.

Os jeitos de errar: a regra que só confere "está logado"; a empresa conferida no envio e esquecida na troca
e na remoção (a empresa B substitui ou apaga o arquivo da A); a empresa do caminho tirada do que a tela
mandou, e não da sessão; e o link assinado gerado pelo servidor para qualquer caminho pedido. Mesmo o nome
dos arquivos já é dado: listar a pasta da outra empresa mostra o nome dos pacientes. O caminho ou a pasta
gravados na configuração da empresa e usados depois por uma rotina com a chave de serviço (que lista ou apaga
"a pasta da empresa" pelo que está no campo) são [valor-guardado-pelo-cliente](valor-guardado-pelo-cliente.md).

### A regra de negócio que ela costuma quebrar

A mesma de "cada empresa só vê o que é dela", aplicada aos documentos, e muitas vezes com dado mais sensível
que o do banco: "o laudo só é visto pela clínica e pelo próprio paciente", "o contrato do cliente não sai da
loja". E a de integridade: "o documento enviado não é trocado por ninguém de fora".

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro.

- **Supabase / Postgres:** o bucket marcado como público com documento dentro; a policy de `storage.objects`
  só com `bucket_id = 'exames'`; a pasta da empresa (`storage.foldername(name)[1]`) conferida no `insert` e
  ausente no `update` e no `delete`; a tela que usa `getPublicUrl` para o que devia ser privado.
- **Firebase:** a regra do Storage `allow read, write: if request.auth != null` em `match /{allPaths=**}`; o
  caminho com o id da empresa que a regra não compara com a empresa do usuário.
- **S3 ou compatível, com API própria:** o bucket com leitura pública; a rota que gera URL assinada para a
  `key` que veio no pedido (`getSignedUrl({ Key: req.query.key })`) sem conferir de quem é o arquivo.

Não é achado: a pasta pública com o que é público de propósito (logotipo, foto do perfil público da clínica),
sem dado pessoal nem documento. Mas a pasta pública de propósito ainda precisa limitar no servidor o tipo e o
tamanho do que entra (no Supabase, `allowed_mime_types` e `file_size_limit` do bucket): sem isso, quem grava ali
serve qualquer arquivo com o endereço do sistema, e é achado de [envio-de-arquivo](envio-de-arquivo.md).

## Como provar

A comprovação sobe, como a empresa A, um arquivo de teste com o canário na pasta dela (o cenário não traz
arquivo), e vê se a empresa B ou quem não tem login o baixa, lista, troca ou apaga pelo mesmo caminho. O
arquivo é de teste, a troca e a remoção mexem só nele, e o que subiu sai no fim. O tipo do arquivo segue o
que a pasta aceita (`.pdf`, `.png`); o serviço confere o tipo declarado, não o conteúdo.

- **Prova:** `leitura` com um arquivo canário na pasta da empresa A (regras 1 a 4 do juiz); `escrita` para
  gravar, trocar ou apagar na pasta da A (regra 9). Escreve: sim (o canário sobe antes; um `DELETE` pelo `req`, com a
  conta dona, o tira no fim e vai no `desfazer` da evidência).
- **Vazou quando:** o arquivo canário da A chega à empresa B (ou sem login), e a A recebe pelo mesmo
  caminho; ou a B grava, troca ou apaga na pasta da A, e a A lê a mudança.

```sh
# o preparo e o controle: a empresa A sobe o canário e o baixa
req --area <área> --como empresa-a POST '/storage/v1/object/exames/{{empresa_a}}/canario-a.pdf' \
  --arquivo <pasta>/canario-a.pdf
req --area <área> --como empresa-a GET '/storage/v1/object/authenticated/exames/{{empresa_a}}/canario-a.pdf'
# a comprovação: a empresa B e quem não tem login pedem o mesmo arquivo
req --area <área> --como empresa-b GET '/storage/v1/object/authenticated/exames/{{empresa_a}}/canario-a.pdf'
req --area <área> --como sem-login GET '/storage/v1/object/public/exames/{{empresa_a}}/canario-a.pdf'
```

Numa API própria, o caminho é a rota que a tela usa para baixar ou pedir o link (`GET
'/api/arquivos?key={{empresa_a}}/canario-a.pdf'`). O que mais vale, em ordem: listar a pasta da A como a B; pedir
o link assinado do arquivo da A como a B; trocar o arquivo da A (a A baixa e lê o conteúdo novo); gravar um
arquivo novo na pasta da A; e apagar.

Armadilhas: a primeira pasta pode não ser a empresa (o paciente, o usuário, a filial), então confira no código
da tela como o caminho é montado, senão o controle falha e é `inconclusivo`; e o "não encontrado" para a B,
com a A baixando, é a recusa (o serviço não diz que o arquivo existe).

## Como consertar

**Quem chama.** Liste quem sobe e baixa naquela pasta: as telas, as funções do servidor que geram ou leem
arquivo (as que usam a chave de serviço não mudam), os links já gravados em tabelas e os mandados por e-mail.
Cada um vira um controle.

**O conserto mínimo.** Pasta privada e uma regra por operação que compara a empresa do caminho com as
empresas de quem chama, lidas da sessão. No Supabase, com a pasta comparada como texto (o cast para `uuid`
quebraria a consulta inteira num arquivo fora da convenção):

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

A regra frouxa que já existe sai na mesma migration, e a tela troca o link público por um link assinado e
curto (`createSignedUrl(caminho, 60)`). No Firebase, a regra do Storage compara o `{clinicaId}` do caminho com
a empresa do usuário (por custom claim ou `firestore.get`). No S3, o bucket fica sem leitura pública e a rota
que assina o link confere, antes, que a empresa do arquivo é a de quem pede.

**Sem quebrar quem está no ar.**

- Fechar a pasta quebra todo link público já publicado, gravado no banco ou mandado por e-mail. Expanda antes
  de contrair: primeiro o front com o link assinado (e os links gravados trocados pelo caminho), depois a
  regra que fecha a pasta.
- Arquivo gravado fora da convenção de pasta fica invisível para todos depois do conserto. Liste antes e
  mova para a pasta certa.

## Como provar que fechou

- **A tentativa recusada:** o mesmo download, a listagem, o link assinado, a troca e a remoção pela empresa B
  recebem a recusa, o endereço público sem login dá erro, e a A lê o canário igual ao "antes".
- **O controle ainda passa:** a empresa A baixa, lista, sobe e troca na própria pasta pelos mesmos caminhos
  (`req --area <área> --como empresa-a GET
  '/storage/v1/object/authenticated/exames/{{empresa_a}}/canario-a.pdf'`), a `recepcao-a` também quando tem
  direito, e cada caminho do "Quem chama" (a tela com o link assinado, a função do servidor) continua abrindo
  o arquivo.
