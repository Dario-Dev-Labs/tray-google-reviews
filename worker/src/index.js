// =========================================================================
// GOOGLE REVIEWS WORKER (Cloudflare Workers + KV)
// Syncs reviews from the Google Business Profile API and serves them as JSON.
// SPDX-License-Identifier: MIT
// =========================================================================

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const jsonHeaders = {
  ...corsHeaders,
  "Content-Type": "application/json",
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"
};

async function get_gmb_access_token(env) {
  if (!env.GMB_CLIENT_ID || !env.GMB_CLIENT_SECRET || !env.GMB_REFRESH_TOKEN) {
    throw new Error("Credenciais do Google não configuradas nas Variáveis de Ambiente deste Worker.");
  }

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GMB_CLIENT_ID,
      client_secret: env.GMB_CLIENT_SECRET,
      refresh_token: env.GMB_REFRESH_TOKEN,
      grant_type: "refresh_token"
    })
  });

  const tokenData = await tokenResponse.json();
  if (!tokenResponse.ok || !tokenData.access_token) {
    throw new Error(`Falha ao obter Access Token do Google: ${tokenData.error || tokenResponse.status}`);
  }

  return tokenData.access_token;
}

const CHAVE_KV_REVIEWS = "gmb_reviews";
const LIMITE_PAGINA_REVIEWS = 50;
const LIMITE_PAGINAS_SEGURANCA = 40;
const NOTA_MINIMA_PADRAO = 1;
const PALAVRAS_EXCLUIDAS_PADRAO = [];
const DIAS_ULTIMA_SEMANA = 7;
const MESES_ULTIMO_TRIMESTRE = 3;
const MILISSEGUNDOS_POR_DIA = 86400000;

const MAPA_ESTRELAS_GMB = {
  ONE: 1,
  TWO: 2,
  THREE: 3,
  FOUR: 4,
  FIVE: 5
};

const HEADERS_CACHE_REVIEWS = {
  ...corsHeaders,
  "Content-Type": "application/json",
  "Cache-Control": "public, max-age=300"
};

// Google policy: Business Profile content may be stored for 30 days at most
const TTL_KV_REVIEWS_SEGUNDOS = 30 * 24 * 60 * 60;

function obter_kv_reviews(env) {
  if (env && env.GOOGLE) {
    return env.GOOGLE;
  }
  if (env && env.KV) {
    return env.KV;
  }
  return null;
}

function converter_nota_estrela_gmb(star_rating) {
  const chave_estrela = String(star_rating || "").toUpperCase();
  return MAPA_ESTRELAS_GMB[chave_estrela] || 0;
}

function limpar_texto_traducao_gmb(comentario_bruto) {
  if (!comentario_bruto || typeof comentario_bruto !== "string") {
    return "";
  }

  const texto_aparado = comentario_bruto.trim();
  const marcador_en = "(Translated by Google)";
  const marcador_pt = "(Tradução do Google)";
  const marcador_original = "(Original)";

  if (
    (texto_aparado.startsWith(marcador_en) || texto_aparado.startsWith(marcador_pt)) &&
    texto_aparado.includes(marcador_original)
  ) {
    const partes_original = texto_aparado.split(marcador_original);
    const trecho_original = partes_original[partes_original.length - 1].trim();
    if (trecho_original) {
      return trecho_original;
    }
  }

  const indice_en = texto_aparado.indexOf(marcador_en);
  if (indice_en > 0) {
    return texto_aparado.slice(0, indice_en).trim();
  }

  const indice_pt = texto_aparado.indexOf(marcador_pt);
  if (indice_pt > 0) {
    return texto_aparado.slice(0, indice_pt).trim();
  }

  return texto_aparado;
}

function normalizar_texto_comparacao_gmb(texto) {
  return String(texto || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

async function ler_json_seguro_gmb(resposta_http) {
  const texto_resposta = await resposta_http.text();
  try {
    const dados_json = JSON.parse(texto_resposta);
    return {
      ok_json: true,
      status: resposta_http.status,
      dados: dados_json,
      texto_bruto: texto_resposta
    };
  } catch (erro_json) {
    return {
      ok_json: false,
      status: resposta_http.status,
      dados: null,
      texto_bruto: texto_resposta.slice(0, 500)
    };
  }
}

async function descobrir_gmb_account_id(access_token, location_id, env) {
  if (env.GMB_ACCOUNT_ID && String(env.GMB_ACCOUNT_ID).replace(/\D/g, "")) {
    return String(env.GMB_ACCOUNT_ID).replace(/\D/g, "");
  }

  const res_v1 = await fetch("https://mybusinessaccountmanagement.googleapis.com/v1/accounts", {
    headers: { Authorization: `Bearer ${access_token}` }
  });
  const leitura_v1 = await ler_json_seguro_gmb(res_v1);

  if (!res_v1.ok || !leitura_v1.ok_json) {
    const detalhe_erro_v1 = leitura_v1.ok_json
      ? JSON.stringify(leitura_v1.dados)
      : leitura_v1.texto_bruto;
    throw new Error(`Falha ao consultar Account Management API v1 (HTTP ${leitura_v1.status}): ${detalhe_erro_v1}. Habilite 'My Business Account Management API' no Google Cloud ou configure a variável GMB_ACCOUNT_ID no Worker.`);
  }

  const lista_contas = Array.isArray(leitura_v1.dados?.accounts) ? leitura_v1.dados.accounts : [];
  const ids_candidatos = lista_contas
    .map(conta => String(conta.name || "").replace(/\D/g, ""))
    .filter(id_conta => id_conta.length > 0);

  if (ids_candidatos.length === 0) {
    throw new Error(`Nenhuma conta encontrada na API v1 para este token Google. Retorno: ${JSON.stringify(leitura_v1.dados)}`);
  }

  if (ids_candidatos.length === 1) {
    return ids_candidatos[0];
  }

  for (const id_candidato of ids_candidatos) {
    const url_teste = `https://mybusiness.googleapis.com/v4/accounts/${id_candidato}/locations/${location_id}/reviews?pageSize=1`;
    const res_teste = await fetch(url_teste, {
      headers: { Authorization: `Bearer ${access_token}` }
    });
    if (res_teste.ok) {
      return id_candidato;
    }
  }

  return ids_candidatos[0];
}

async function buscar_gmb_reviews_raw(env) {
  if (!env.GMB_LOCATION_ID) {
    throw new Error("GMB_LOCATION_ID não configurado.");
  }

  const access_token = await get_gmb_access_token(env);
  const location_id = String(env.GMB_LOCATION_ID).replace(/\D/g, "");
  const account_id = await descobrir_gmb_account_id(access_token, location_id, env);

  const todas_avaliacoes = [];
  const paginas_raw = [];
  const tokens_vistos = new Set();

  let pagina_token = "";
  let contador_paginas = 0;
  let nota_media = 0;
  let total_avaliacoes = 0;

  while (contador_paginas < LIMITE_PAGINAS_SEGURANCA) {
    contador_paginas += 1;

    const url_reviews = new URL(`https://mybusiness.googleapis.com/v4/accounts/${account_id}/locations/${location_id}/reviews`);
    url_reviews.searchParams.set("pageSize", String(LIMITE_PAGINA_REVIEWS));
    url_reviews.searchParams.set("orderBy", "updateTime desc");
    if (pagina_token) {
      url_reviews.searchParams.set("pageToken", pagina_token);
    }

    const res_reviews = await fetch(url_reviews.toString(), {
      headers: { Authorization: `Bearer ${access_token}` }
    });
    const leitura_reviews = await ler_json_seguro_gmb(res_reviews);

    if (!res_reviews.ok || !leitura_reviews.ok_json) {
      const detalhe_erro_reviews = leitura_reviews.ok_json
        ? JSON.stringify(leitura_reviews.dados)
        : leitura_reviews.texto_bruto;
      throw new Error(`Erro na API Google Reviews v4 (HTTP ${leitura_reviews.status}): ${detalhe_erro_reviews}`);
    }

    const dados_pagina = leitura_reviews.dados;
    paginas_raw.push(dados_pagina);

    if (typeof dados_pagina.averageRating === "number") {
      nota_media = dados_pagina.averageRating;
    }
    if (typeof dados_pagina.totalReviewCount === "number") {
      total_avaliacoes = dados_pagina.totalReviewCount;
    }

    if (Array.isArray(dados_pagina.reviews)) {
      for (const item_review of dados_pagina.reviews) {
        todas_avaliacoes.push(item_review);
      }
    }

    const proximo_token = dados_pagina.nextPageToken || "";
    if (!proximo_token || tokens_vistos.has(proximo_token)) {
      break;
    }

    tokens_vistos.add(proximo_token);
    pagina_token = proximo_token;
  }

  return {
    account_id: account_id,
    location_id: location_id,
    nota_media: nota_media,
    total_avaliacoes: total_avaliacoes,
    paginas_consultadas: contador_paginas,
    quantidade_coletada: todas_avaliacoes.length,
    reviews: todas_avaliacoes,
    google_reviews_raw: paginas_raw
  };
}

async function sincronizar_gmb_reviews(env) {
  const dados_raw = await buscar_gmb_reviews_raw(env);
  const mapa_unicos = new Map();

  for (const item of dados_raw.reviews) {
    const id_review = item.reviewId || `${item.createTime || ""}_${item.reviewer?.displayName || "anon"}`;
    if (mapa_unicos.has(id_review)) {
      continue;
    }

    const midias_item = Array.isArray(item.reviewMediaItems)
      ? item.reviewMediaItems
          .filter(midia => midia && (midia.thumbnailUrl || midia.videoUrl))
          .map(midia => ({
            thumbnail_url: midia.thumbnailUrl || "",
            video_url: midia.videoUrl || "",
            tipo: midia.videoUrl ? "video" : "imagem"
          }))
      : [];

    mapa_unicos.set(id_review, {
      id_review: id_review,
      autor_nome: item.reviewer?.displayName || "Cliente Google",
      autor_foto: item.reviewer?.profilePhotoUrl || "",
      anonimo: Boolean(item.reviewer?.isAnonymous),
      nota: converter_nota_estrela_gmb(item.starRating),
      comentario: limpar_texto_traducao_gmb(item.comment || ""),
      criado_em: item.createTime || "",
      atualizado_em: item.updateTime || "",
      midias: midias_item,
      resposta_proprietario: item.reviewReply
        ? {
            comentario: item.reviewReply.comment || "",
            atualizado_em: item.reviewReply.updateTime || ""
          }
        : null
    });
  }

  const lista_normalizada = Array.from(mapa_unicos.values()).sort((item_a, item_b) => {
    const data_a = Date.parse(item_a.criado_em || item_a.atualizado_em || 0) || 0;
    const data_b = Date.parse(item_b.criado_em || item_b.atualizado_em || 0) || 0;
    return data_b - data_a;
  });

  const nota_media_arredondada = typeof dados_raw.nota_media === "number"
    ? Number(dados_raw.nota_media.toFixed(1))
    : 0;

  const estado_reviews = {
    account_id: dados_raw.account_id,
    location_id: dados_raw.location_id,
    nota_media: nota_media_arredondada,
    total_avaliacoes: dados_raw.total_avaliacoes,
    total_armazenado: lista_normalizada.length,
    ultima_atualizacao: new Date().toISOString(),
    avaliacoes: lista_normalizada
  };

  const kv_reviews = obter_kv_reviews(env);
  if (kv_reviews) {
    await kv_reviews.put(CHAVE_KV_REVIEWS, JSON.stringify(estado_reviews), {
      expirationTtl: TTL_KV_REVIEWS_SEGUNDOS
    });
  }

  return estado_reviews;
}

function filtrar_gmb_reviews(dados_reviews, url_params) {
  const base_dados = dados_reviews && typeof dados_reviews === "object" ? dados_reviews : {};
  const lista_origem = Array.isArray(base_dados.avaliacoes) ? base_dados.avaliacoes : [];

  const param_min_rating = url_params ? parseInt(url_params.get("min_rating") || "", 10) : NaN;
  const nota_minima = !isNaN(param_min_rating) && param_min_rating >= 1 && param_min_rating <= 5
    ? param_min_rating
    : NOTA_MINIMA_PADRAO;

  const param_only_text = url_params ? url_params.get("only_text") : null;
  const somente_com_texto = param_only_text === null
    ? true
    : param_only_text !== "0" && param_only_text !== "false";

  const param_only_photos = url_params ? url_params.get("only_photos") : null;
  const somente_com_fotos = param_only_photos === "1" || param_only_photos === "true";
  const somente_sem_fotos = param_only_photos === "none" || param_only_photos === "only_text";

  const param_sort = url_params ? (url_params.get("sort") || "recent").toLowerCase() : "recent";
  const ordenacao = ["recent", "rating", "photos_first", "random"].includes(param_sort) ? param_sort : "recent";

  const param_limit = url_params ? parseInt(url_params.get("limit") || "0", 10) : 0;
  const limite_itens = !isNaN(param_limit) && param_limit > 0 ? param_limit : 0;

  let palavras_excluidas = PALAVRAS_EXCLUIDAS_PADRAO.map(normalizar_texto_comparacao_gmb);
  if (url_params && url_params.has("exclude")) {
    const exclude_bruto = url_params.get("exclude") || "";
    palavras_excluidas = exclude_bruto
      .split(",")
      .map(normalizar_texto_comparacao_gmb)
      .filter(palavra => palavra.length > 0);
  }

  let lista_filtrada = lista_origem.filter(item => {
    const nota_item = Number(item.nota || 0);
    if (nota_item < nota_minima) {
      return false;
    }

    const texto_comentario = String(item.comentario || "").trim();
    if (somente_com_texto && texto_comentario.length === 0) {
      return false;
    }

    const tem_midia = Array.isArray(item.midias) && item.midias.length > 0;
    if (somente_com_fotos && !tem_midia) {
      return false;
    }
    if (somente_sem_fotos && tem_midia) {
      return false;
    }

    if (palavras_excluidas.length > 0 && texto_comentario.length > 0) {
      const texto_normalizado = normalizar_texto_comparacao_gmb(texto_comentario);
      const possui_termo_bloqueado = palavras_excluidas.some(termo => texto_normalizado.includes(termo));
      if (possui_termo_bloqueado) {
        return false;
      }
    }

    return true;
  });

  if (ordenacao === "rating") {
    lista_filtrada = [...lista_filtrada].sort((item_a, item_b) => {
      if (item_b.nota !== item_a.nota) {
        return item_b.nota - item_a.nota;
      }
      const data_a = Date.parse(item_a.criado_em || item_a.atualizado_em || 0) || 0;
      const data_b = Date.parse(item_b.criado_em || item_b.atualizado_em || 0) || 0;
      return data_b - data_a;
    });
  } else if (ordenacao === "photos_first") {
    lista_filtrada = [...lista_filtrada].sort((item_a, item_b) => {
      const tem_midia_a = Array.isArray(item_a.midias) && item_a.midias.length > 0 ? 1 : 0;
      const tem_midia_b = Array.isArray(item_b.midias) && item_b.midias.length > 0 ? 1 : 0;
      if (tem_midia_b !== tem_midia_a) {
        return tem_midia_b - tem_midia_a;
      }
      const data_a = Date.parse(item_a.criado_em || item_a.atualizado_em || 0) || 0;
      const data_b = Date.parse(item_b.criado_em || item_b.atualizado_em || 0) || 0;
      return data_b - data_a;
    });
  } else if (ordenacao === "random") {
    lista_filtrada = [...lista_filtrada];
    for (let indice = lista_filtrada.length - 1; indice > 0; indice -= 1) {
      const indice_aleatorio = Math.floor(Math.random() * (indice + 1));
      const item_temporario = lista_filtrada[indice];
      lista_filtrada[indice] = lista_filtrada[indice_aleatorio];
      lista_filtrada[indice_aleatorio] = item_temporario;
    }
  } else {
    lista_filtrada = [...lista_filtrada].sort((item_a, item_b) => {
      const data_a = Date.parse(item_a.criado_em || item_a.atualizado_em || 0) || 0;
      const data_b = Date.parse(item_b.criado_em || item_b.atualizado_em || 0) || 0;
      return data_b - data_a;
    });
  }

  if (limite_itens > 0) {
    lista_filtrada = lista_filtrada.slice(0, limite_itens);
  }

  return {
    nota_media: base_dados.nota_media || 0,
    total_avaliacoes: base_dados.total_avaliacoes || 0,
    total_filtrado: lista_filtrada.length,
    ultima_atualizacao: base_dados.ultima_atualizacao || null,
    avaliacoes: lista_filtrada
  };
}

function calcular_distribuicao_notas_gmb(lista_avaliacoes) {
  const distribuicao = {
    "5": 0,
    "4": 0,
    "3": 0,
    "2": 0,
    "1": 0
  };
  let soma_notas = 0;
  let quantidade_validas = 0;

  for (const item of lista_avaliacoes || []) {
    const nota_num = Number(item.nota || 0);
    if (nota_num >= 1 && nota_num <= 5) {
      const chave_nota = String(nota_num);
      distribuicao[chave_nota] += 1;
      soma_notas += nota_num;
      quantidade_validas += 1;
    }
  }

  const nota_media_calculada = quantidade_validas > 0
    ? Number((soma_notas / quantidade_validas).toFixed(2))
    : 0;

  return {
    distribuicao: distribuicao,
    nota_media_calculada: nota_media_calculada
  };
}

async function obter_reviews_base_kv_ou_api(env, forcar_sync) {
  const kv_reviews = obter_kv_reviews(env);

  if (!forcar_sync && kv_reviews) {
    const raw_reviews = await kv_reviews.get(CHAVE_KV_REVIEWS);
    if (raw_reviews) {
      return {
        origem_dados: "kv",
        dados_reviews: JSON.parse(raw_reviews)
      };
    }
  }

  const dados_sincronizados = await sincronizar_gmb_reviews(env);
  return {
    origem_dados: "api_google_sincronizada",
    dados_reviews: dados_sincronizados
  };
}

function filtrar_gmb_reviews_por_periodo(dados_reviews, data_inicio_ms, data_fim_ms, descricao_periodo, url_params) {
  const base_dados = dados_reviews && typeof dados_reviews === "object" ? dados_reviews : {};
  const lista_origem = Array.isArray(base_dados.avaliacoes) ? base_dados.avaliacoes : [];

  const tem_min_rating = Boolean(url_params && url_params.has("min_rating"));
  const param_min_rating = tem_min_rating ? parseInt(url_params.get("min_rating") || "", 10) : 1;
  const nota_minima = !isNaN(param_min_rating) && param_min_rating >= 1 && param_min_rating <= 5
    ? param_min_rating
    : 1;

  const tem_only_text = Boolean(url_params && url_params.has("only_text"));
  const param_only_text = tem_only_text ? url_params.get("only_text") : "0";
  const somente_com_texto = param_only_text === "1" || param_only_text === "true";

  const tem_exclude = Boolean(url_params && url_params.has("exclude"));
  const palavras_excluidas = tem_exclude
    ? String(url_params.get("exclude") || "")
        .split(",")
        .map(normalizar_texto_comparacao_gmb)
        .filter(palavra => palavra.length > 0)
    : [];

  const lista_periodo = lista_origem
    .filter(item => {
      const data_texto = item.criado_em || item.atualizado_em || "";
      const timestamp_item = Date.parse(data_texto);
      if (isNaN(timestamp_item)) {
        return false;
      }
      if (timestamp_item < data_inicio_ms || timestamp_item > data_fim_ms) {
        return false;
      }

      const nota_item = Number(item.nota || 0);
      if (nota_item < nota_minima) {
        return false;
      }

      const texto_comentario = String(item.comentario || "").trim();
      if (somente_com_texto && texto_comentario.length === 0) {
        return false;
      }

      if (palavras_excluidas.length > 0 && texto_comentario.length > 0) {
        const texto_normalizado = normalizar_texto_comparacao_gmb(texto_comentario);
        const possui_termo_bloqueado = palavras_excluidas.some(termo => texto_normalizado.includes(termo));
        if (possui_termo_bloqueado) {
          return false;
        }
      }

      return true;
    })
    .sort((item_a, item_b) => {
      const data_a = Date.parse(item_a.criado_em || item_a.atualizado_em || 0) || 0;
      const data_b = Date.parse(item_b.criado_em || item_b.atualizado_em || 0) || 0;
      return data_b - data_a;
    });

  const resumo_periodo = calcular_distribuicao_notas_gmb(lista_periodo);

  return {
    periodo: descricao_periodo,
    periodo_inicio: new Date(data_inicio_ms).toISOString(),
    periodo_fim: new Date(data_fim_ms).toISOString(),
    nota_media_geral: base_dados.nota_media || 0,
    total_avaliacoes_geral: base_dados.total_avaliacoes || 0,
    ultima_atualizacao_kv: base_dados.ultima_atualizacao || null,
    total_no_periodo: lista_periodo.length,
    nota_media_periodo: resumo_periodo.nota_media_calculada,
    resumo_notas_periodo: resumo_periodo.distribuicao,
    avaliacoes: lista_periodo
  };
}

async function montar_log_kv_reviews(env) {
  const nome_binding = env && env.GOOGLE ? "GOOGLE" : (env && env.KV ? "KV" : "nenhum");
  const kv_reviews = obter_kv_reviews(env);

  if (!kv_reviews) {
    return {
      kv_configurado: false,
      kv_binding_usado: nome_binding,
      chave_kv: CHAVE_KV_REVIEWS,
      mensagem: "Nenhum binding de KV (GOOGLE ou KV) está associado a este Worker."
    };
  }

  const raw_kv = await kv_reviews.get(CHAVE_KV_REVIEWS);
  if (!raw_kv) {
    return {
      kv_configurado: true,
      kv_binding_usado: nome_binding,
      chave_kv: CHAVE_KV_REVIEWS,
      existe_no_kv: false,
      mensagem: "Nenhum dado encontrado no KV. Acesse /sync-reviews para executar a primeira sincronização."
    };
  }

  const tamanho_bytes = new TextEncoder().encode(raw_kv).length;
  let dados_kv = null;
  try {
    dados_kv = JSON.parse(raw_kv);
  } catch (erro_parse) {
    return {
      kv_configurado: true,
      kv_binding_usado: nome_binding,
      chave_kv: CHAVE_KV_REVIEWS,
      existe_no_kv: true,
      tamanho_bytes: tamanho_bytes,
      erro_json: erro_parse.message,
      conteudo_bruto_texto: raw_kv
    };
  }

  const lista_kv = Array.isArray(dados_kv.avaliacoes) ? dados_kv.avaliacoes : [];
  const resumo_kv = calcular_distribuicao_notas_gmb(lista_kv);

  let quantidade_com_texto = 0;
  let quantidade_sem_texto = 0;
  for (const item of lista_kv) {
    if (String(item.comentario || "").trim().length > 0) {
      quantidade_com_texto += 1;
    } else {
      quantidade_sem_texto += 1;
    }
  }

  const ts_atualizacao = Date.parse(dados_kv.ultima_atualizacao || "");
  const idade_cache_minutos = !isNaN(ts_atualizacao)
    ? Number(((Date.now() - ts_atualizacao) / 60000).toFixed(2))
    : null;

  const mais_recente = lista_kv.length > 0 ? (lista_kv[0].criado_em || lista_kv[0].atualizado_em || null) : null;
  const mais_antiga = lista_kv.length > 0 ? (lista_kv[lista_kv.length - 1].criado_em || lista_kv[lista_kv.length - 1].atualizado_em || null) : null;

  return {
    kv_configurado: true,
    kv_binding_usado: nome_binding,
    chave_kv: CHAVE_KV_REVIEWS,
    existe_no_kv: true,
    tamanho_bytes: tamanho_bytes,
    diagnostico: {
      account_id: dados_kv.account_id || null,
      location_id: dados_kv.location_id || null,
      ultima_atualizacao: dados_kv.ultima_atualizacao || null,
      idade_cache_minutos: idade_cache_minutos,
      nota_media_google: dados_kv.nota_media || 0,
      nota_media_calculada_armazenada: resumo_kv.nota_media_calculada,
      total_avaliacoes_google: dados_kv.total_avaliacoes || 0,
      total_armazenado_kv: lista_kv.length,
      quantidade_com_texto: quantidade_com_texto,
      quantidade_sem_texto: quantidade_sem_texto,
      distribuicao_notas: resumo_kv.distribuicao,
      avaliacao_mais_recente: mais_recente,
      avaliacao_mais_antiga: mais_antiga
    },
    dados_salvos_no_kv: dados_kv
  };
}

const ROTAS_ADMIN = ["/sync-reviews", "/raw-reviews", "/reviews-kv-log", "/reviews-ultima-semana", "/reviews-3-meses"];

// Admin routes require the ADMIN_TOKEN secret (header "Authorization: Bearer <token>")
function requisicao_autorizada(request, env) {
  if (!env.ADMIN_TOKEN) {
    return false;
  }
  return request.headers.get("Authorization") === `Bearer ${env.ADMIN_TOKEN}`;
}

export default {
  // Cron Trigger (see wrangler.toml)
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      sincronizar_gmb_reviews(env).catch(erro => console.error("Review sync failed:", erro.message))
    );
  },

  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    const url = new URL(request.url);
    const responder = (dados, status = 200, headers = jsonHeaders) =>
      new Response(JSON.stringify(dados), { status, headers });

    try {
      if (ROTAS_ADMIN.includes(url.pathname) && !requisicao_autorizada(request, env)) {
        return responder({ success: false, error: "Unauthorized" }, 401);
      }

      if (url.pathname === "/reviews") {
        // Public route: reads KV only, so visitors can never trigger Google API calls
        const kv_reviews = obter_kv_reviews(env);
        const raw_reviews = kv_reviews ? await kv_reviews.get(CHAVE_KV_REVIEWS) : null;
        const dados_filtrados = filtrar_gmb_reviews(raw_reviews ? JSON.parse(raw_reviews) : null, url.searchParams);
        const usar_nocache = url.searchParams.get("nocache") === "1" || !raw_reviews;
        return responder(dados_filtrados, 200, usar_nocache ? jsonHeaders : HEADERS_CACHE_REVIEWS);
      }

      if (url.pathname === "/sync-reviews") {
        const resultado = await sincronizar_gmb_reviews(env);
        return responder({ success: true, ...resultado });
      }

      if (url.pathname === "/raw-reviews") {
        return responder(await buscar_gmb_reviews_raw(env));
      }

      if (url.pathname === "/reviews-kv-log") {
        return responder(await montar_log_kv_reviews(env));
      }

      if (url.pathname === "/reviews-ultima-semana" || url.pathname === "/reviews-3-meses") {
        const agora = new Date();
        const inicio = new Date(agora.getTime());
        const semana = url.pathname === "/reviews-ultima-semana";
        if (semana) {
          inicio.setTime(agora.getTime() - DIAS_ULTIMA_SEMANA * MILISSEGUNDOS_POR_DIA);
        } else {
          inicio.setMonth(inicio.getMonth() - MESES_ULTIMO_TRIMESTRE);
        }

        const base = await obter_reviews_base_kv_ou_api(env, url.searchParams.get("ao_vivo") === "1");
        const periodo = filtrar_gmb_reviews_por_periodo(
          base.dados_reviews,
          inicio.getTime(),
          agora.getTime(),
          semana ? "ultima_semana_7_dias" : "ultimos_3_meses",
          url.searchParams
        );
        return responder({ origem_dados: base.origem_dados, ...periodo });
      }

      return responder({ success: false, error: "Not Found" }, 404);
    } catch (err) {
      console.error(err);
      // Details stay in the logs; only admins see them in the response
      const detalhe = requisicao_autorizada(request, env) ? err.message : "Internal error";
      return responder({ success: false, error: detalhe }, 500);
    }
  }
};
