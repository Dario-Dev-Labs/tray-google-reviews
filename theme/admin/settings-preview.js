// Live preview for the admin tab. Requires jQuery (already loaded by the Tray admin).
// Add this method to your dashboard object and call this.iniciar_preview_google_reviews()
// inside init(), BEFORE the function that saves the settings.
// SPDX-License-Identifier: MIT

const google_reviews_preview = {
    iniciar_preview_google_reviews: function(){
        const URL_WORKER_PADRAO = 'https://your-worker.your-subdomain.workers.dev/reviews';
        const CORES_PADRAO_PREVIEW = {
            gmb_reviews_cor_fundo_secao: '#ffffff',
            gmb_reviews_cor_fundo_card: '#f8f9fa',
            gmb_reviews_cor_borda_card: '#eeeeee',
            gmb_reviews_cor_texto_nome: '#111111',
            gmb_reviews_cor_texto_data: '#777777',
            gmb_reviews_cor_texto_comentario: '#222222',
            gmb_reviews_cor_estrelas: '#fbbc05',
            gmb_reviews_cor_link: '#1976d2'
        };
        const TEXTOS_PADRAO_PREVIEW = {
            gmb_reviews_worker_url: URL_WORKER_PADRAO,
            gmb_reviews_palavras_excluidas: '',
            gmb_reviews_limite: '0'
        };

        Object.keys(TEXTOS_PADRAO_PREVIEW).forEach(function(nome_campo){
            const campo_el = $(`input[name="${nome_campo}"]`);
            if (campo_el.length && String(campo_el.val() || '').trim() === '') {
                campo_el.val(TEXTOS_PADRAO_PREVIEW[nome_campo]);
            }
        });

        Object.keys(CORES_PADRAO_PREVIEW).forEach(function(nome_cor){
            const campo_cor = $(`input[name="${nome_cor}"]`);
            if (campo_cor.length) {
                const valor_atual = String(campo_cor.val() || '').trim();
                const cor_final = valor_atual || CORES_PADRAO_PREVIEW[nome_cor];
                if (!valor_atual) {
                    campo_cor.val(cor_final);
                }
                const grupo_picker = campo_cor.closest('.colorpicker-theme');
                if (grupo_picker.length && typeof grupo_picker.colorpicker === 'function') {
                    grupo_picker.colorpicker('setValue', cor_final);
                } else {
                    grupo_picker.find('span i').css('background', cor_final);
                }
            }
        });

        let pagina_preview = 0;
        let filtro_midia_preview = 'all';
        let dados_preview_cache = null;
        let timer_debounce_preview = null;

        function formatar_tempo_relativo_preview(data_iso){
            const ts_data = Date.parse(data_iso || '');
            if (isNaN(ts_data)) {
                return 'recentemente';
            }
            const diff_dias = Math.max(0, Math.floor((Date.now() - ts_data) / 86400000));
            if (diff_dias === 0) return 'hoje';
            if (diff_dias === 1) return 'há 1 dia';
            if (diff_dias < 30) return `há ${diff_dias} dias`;
            const diff_meses = Math.floor(diff_dias / 30);
            if (diff_meses === 1) return 'há 1 mês';
            if (diff_meses < 12) return `há ${diff_meses} meses`;
            const diff_anos = Math.floor(diff_dias / 365);
            return diff_anos === 1 ? 'há 1 ano' : `há ${diff_anos} anos`;
        }

        function criar_svg_estrela_preview(cor_preenchida, tamanho_px){
            return `<svg width="${tamanho_px}" height="${tamanho_px}" viewBox="0 0 24 24" fill="${cor_preenchida}"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>`;
        }

        function criar_svg_google_preview(){
            return '<svg width="22" height="22" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
        }

        function criar_svg_verificado_preview(){
            return '<svg width="14" height="14" viewBox="0 0 24 24" fill="#1a73e8"><path d="M12 2l2.39 1.72 2.92-.39 1.07 2.75 2.75 1.07-.39 2.92L22 12l-1.72 2.39.39 2.92-2.75 1.07-1.07 2.75-2.92-.39L12 22l-2.39-1.72-2.92.39-1.07-2.75-2.75-1.07.39-2.92L2 12l1.72-2.39-.39-2.92 2.75-1.07 1.07-2.75 2.92.39L12 2zm-1.2 13.4l5.2-5.2-1.4-1.4-3.8 3.8-1.8-1.8-1.4 1.4 3.2 3.2z"/></svg>';
        }

        function escapar_texto_preview(texto){
            // Also escapes quotes: values are used inside HTML attributes
            return $('<div>').text(String(texto || '')).html().replace(/"/g, '&quot;').replace(/'/g, '&#39;');
        }

        function criar_html_midia_preview(lista_midias, modo_midia){
            if (modo_midia !== 'cards_e_modal' || !Array.isArray(lista_midias) || lista_midias.length === 0) {
                return '';
            }
            const qtd_midias = lista_midias.length;
            const qtd_exibir = Math.min(qtd_midias, 3);
            const classe_grid = qtd_exibir === 1 ? 'gmb-pv-media-1' : (qtd_exibir === 2 ? 'gmb-pv-media-2' : 'gmb-pv-media-3');
            let html_itens = '';

            for (let idx = 0; idx < qtd_exibir; idx += 1) {
                const item_m = lista_midias[idx];
                const url_thumb = escapar_texto_preview(item_m.thumbnail_url || '');
                if (!url_thumb) continue;
                const extra_count = qtd_midias - 3;
                const badge_extra = (idx === 2 && extra_count > 0)
                    ? `<div class="gmb-pv-media-badge">+${extra_count}</div>`
                    : (item_m.video_url ? `<div class="gmb-pv-media-badge" style="background:rgba(0,0,0,0.28);">▶</div>` : '');

                html_itens += `<div class="gmb-pv-media-item"><img src="${url_thumb}" alt="Foto cliente" loading="lazy" referrerpolicy="no-referrer">${badge_extra}</div>`;
            }

            return html_itens ? `<div class="gmb-pv-media ${classe_grid}">${html_itens}</div>` : '';
        }

        function mapear_filtro_conteudo_api(filtro_conteudo){
            if (filtro_conteudo === 'somente_fotos') {
                return { only_text: '0', only_photos: '1' };
            }
            if (filtro_conteudo === 'somente_texto') {
                return { only_text: '1', only_photos: 'none' };
            }
            if (filtro_conteudo === 'todas') {
                return { only_text: '0', only_photos: '0' };
            }
            return { only_text: '1', only_photos: '0' };
        }

        function ler_configuracoes_preview(){
            const filtro_conteudo = String($('select[name="gmb_reviews_filtro_conteudo"]').val() || 'com_texto_e_midia');
            const mapa_api = mapear_filtro_conteudo_api(filtro_conteudo);

            return {
                worker_url: String($('input[name="gmb_reviews_worker_url"]').val() || URL_WORKER_PADRAO).trim() || URL_WORKER_PADRAO,
                nota_minima: String($('select[name="gmb_reviews_nota_minima"]').val() || '1'),
                filtro_conteudo: filtro_conteudo,
                somente_texto: mapa_api.only_text,
                somente_fotos: mapa_api.only_photos,
                modo_midia: String($('select[name="gmb_reviews_modo_midia"]').val() || 'cards_e_modal'),
                ordenacao: String($('select[name="gmb_reviews_ordenacao"]').val() || 'recent'),
                limite: String($('input[name="gmb_reviews_limite"]').val() || '0'),
                palavras_excluidas: String($('input[name="gmb_reviews_palavras_excluidas"]').val() || ''),
                exibir_cabecalho: $('input[name="gmb_reviews_exibir_cabecalho"]').is(':checked'),
                exibir_selo: $('input[name="gmb_reviews_exibir_selo_verificado"]').is(':checked'),
                exibir_resposta: $('input[name="gmb_reviews_exibir_resposta"]').is(':checked'),
                exibir_filtro_midia: $('input[name="gmb_reviews_exibir_filtro_midia"]').is(':checked'),
                exibir_botao_avaliar: $('input[name="gmb_reviews_exibir_botao_avaliar"]').is(':checked'),
                link_avaliar: String($('input[name="gmb_reviews_link_avaliar"]').val() || '').trim(),
                cor_fundo_secao: String($('input[name="gmb_reviews_cor_fundo_secao"]').val() || CORES_PADRAO_PREVIEW.gmb_reviews_cor_fundo_secao).trim(),
                cor_fundo_card: String($('input[name="gmb_reviews_cor_fundo_card"]').val() || CORES_PADRAO_PREVIEW.gmb_reviews_cor_fundo_card).trim(),
                cor_borda_card: String($('input[name="gmb_reviews_cor_borda_card"]').val() || CORES_PADRAO_PREVIEW.gmb_reviews_cor_borda_card).trim(),
                cor_texto_nome: String($('input[name="gmb_reviews_cor_texto_nome"]').val() || CORES_PADRAO_PREVIEW.gmb_reviews_cor_texto_nome).trim(),
                cor_texto_data: String($('input[name="gmb_reviews_cor_texto_data"]').val() || CORES_PADRAO_PREVIEW.gmb_reviews_cor_texto_data).trim(),
                cor_texto_comentario: String($('input[name="gmb_reviews_cor_texto_comentario"]').val() || CORES_PADRAO_PREVIEW.gmb_reviews_cor_texto_comentario).trim(),
                cor_estrelas: String($('input[name="gmb_reviews_cor_estrelas"]').val() || CORES_PADRAO_PREVIEW.gmb_reviews_cor_estrelas).trim(),
                cor_link: String($('input[name="gmb_reviews_cor_link"]').val() || CORES_PADRAO_PREVIEW.gmb_reviews_cor_link).trim()
            };
        }

        function renderizar_preview_gmb(){
            const container_pv = $('#gmb-reviews-live-preview');
            if (!container_pv.length || !dados_preview_cache) {
                return;
            }

            const cfg = ler_configuracoes_preview();
            Object.keys(cfg).filter(chave => chave.startsWith('cor_')).forEach(function(chave){
                cfg[chave] = escapar_texto_preview(cfg[chave]);
            });
            container_pv.css('background-color', cfg.cor_fundo_secao);

            const lista_base = Array.isArray(dados_preview_cache.avaliacoes) ? dados_preview_cache.avaliacoes : [];
            const lista_com_midia = lista_base.filter(item => Array.isArray(item.midias) && item.midias.length > 0);
            const lista_sem_midia = lista_base.filter(item => !Array.isArray(item.midias) || item.midias.length === 0);

            if (cfg.filtro_conteudo === 'somente_fotos' || cfg.filtro_conteudo === 'somente_texto' || lista_com_midia.length === 0) {
                filtro_midia_preview = 'all';
            }

            const lista_avaliacoes = filtro_midia_preview === 'media'
                ? lista_com_midia
                : (filtro_midia_preview === 'text' ? lista_sem_midia : lista_base);

            const nota_media_fmt = Number(dados_preview_cache.nota_media || 0).toFixed(1).replace('.', ',');
            const total_geral = Number(dados_preview_cache.total_avaliacoes || 0);

            let html_header = '';
            if (cfg.exibir_cabecalho) {
                let estrelas_header = '';
                for (let i = 0; i < 5; i += 1) {
                    estrelas_header += criar_svg_estrela_preview(cfg.cor_estrelas, 20);
                }
                const btn_avaliar_html = cfg.exibir_botao_avaliar
                    ? `<span class="gmb-pv-rate-btn"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-3.11 10.22-1.88 1.63.56 2.43c.11.48-.41.86-.83.6L12 15.6l-2.74 1.28c-.42.26-.94-.12-.83-.6l.56-2.43-1.88-1.63c-.37-.32-.17-.93.32-.97l2.49-.21.97-2.29c.19-.45.83-.45 1.02 0l.97 2.29 2.49.21c.49.04.69.65.32.97z"/></svg> Avaliar</span>`
                    : '';

                html_header = `
                    <div class="gmb-pv-header">
                        ${criar_svg_google_preview()}
                        <span class="gmb-pv-score">${nota_media_fmt}</span>
                        <span style="display:flex;gap:2px;">${estrelas_header}</span>
                        <span class="gmb-pv-total">(${total_geral})</span>
                        ${btn_avaliar_html}
                    </div>
                `;
            }

            let html_filtros = '';
            if (cfg.exibir_filtro_midia && cfg.filtro_conteudo !== 'somente_fotos' && cfg.filtro_conteudo !== 'somente_texto' && lista_com_midia.length > 0) {
                const btn_texto_html = lista_sem_midia.length > 0
                    ? `<button type="button" class="gmb-pv-filter-btn ${filtro_midia_preview === 'text' ? 'active' : ''}" data-filter="text">Apenas texto (${lista_sem_midia.length})</button>`
                    : '';

                html_filtros = `
                    <div class="gmb-pv-filters">
                        <button type="button" class="gmb-pv-filter-btn ${filtro_midia_preview === 'all' ? 'active' : ''}" data-filter="all">Tudo (${lista_base.length})</button>
                        <button type="button" class="gmb-pv-filter-btn ${filtro_midia_preview === 'media' ? 'active' : ''}" data-filter="media">Com fotos e vídeos (${lista_com_midia.length})</button>
                        ${btn_texto_html}
                    </div>
                `;
            }

            if (lista_avaliacoes.length === 0) {
                container_pv.html(`${html_header}${html_filtros}<div style="text-align:center;color:#777;padding:20px;">Nenhuma avaliação encontrada com os filtros selecionados.</div>`);
                return;
            }

            const cards_por_pagina = 4;
            const total_paginas = Math.max(1, Math.ceil(lista_avaliacoes.length / cards_por_pagina));
            if (pagina_preview >= total_paginas) {
                pagina_preview = 0;
            }
            if (pagina_preview < 0) {
                pagina_preview = total_paginas - 1;
            }

            const inicio_slice = pagina_preview * cards_por_pagina;
            const itens_pagina = lista_avaliacoes.slice(inicio_slice, inicio_slice + cards_por_pagina);
            const paleta_fallback = ['#1a73e8', '#0f9d58', '#f4511e', '#8e24aa', '#00897b'];

            let html_cards = '';
            itens_pagina.forEach(function(item_rev, idx_card){
                const nome_autor = escapar_texto_preview(item_rev.autor_nome || 'Cliente');
                const inicial_autor = escapar_texto_preview((item_rev.autor_nome || 'C').charAt(0).toUpperCase());
                const cor_fallback = paleta_fallback[(inicio_slice + idx_card) % paleta_fallback.length];
                const avatar_html = item_rev.autor_foto
                    ? `<img class="gmb-pv-avatar" src="${escapar_texto_preview(item_rev.autor_foto)}" alt="${nome_autor}" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';"><div class="gmb-pv-avatar-fallback" style="display:none;background:${cor_fallback};">${inicial_autor}</div>`
                    : `<div class="gmb-pv-avatar-fallback" style="background:${cor_fallback};">${inicial_autor}</div>`;

                let estrelas_card = '';
                const nota_item = Number(item_rev.nota || 5);
                for (let s = 1; s <= 5; s += 1) {
                    estrelas_card += criar_svg_estrela_preview(s <= nota_item ? cfg.cor_estrelas : '#dcdcdc', 15);
                }

                const comentario_limpo = String(item_rev.comentario || '').trim();
                const texto_comentario_html = escapar_texto_preview(comentario_limpo);
                const html_midias = criar_html_midia_preview(item_rev.midias, cfg.modo_midia);
                const tem_midia_no_card = Boolean(html_midias);
                const tem_midia_oculta = cfg.modo_midia === 'somente_modal' && Array.isArray(item_rev.midias) && item_rev.midias.length > 0;
                const tem_leia_mais = tem_midia_oculta || (tem_midia_no_card ? comentario_limpo.length > 110 : comentario_limpo.length > 290);

                html_cards += `
                    <div class="gmb-pv-card ${tem_midia_no_card ? 'gmb-pv-has-media' : ''}" style="background:${cfg.cor_fundo_card};border:1px solid ${cfg.cor_borda_card};">
                        <div class="gmb-pv-card-top">
                            ${avatar_html}
                            <div>
                                <div class="gmb-pv-author-line" style="color:${cfg.cor_texto_nome};">
                                    <span>${nome_autor}</span>
                                    ${cfg.exibir_selo ? criar_svg_verificado_preview() : ''}
                                </div>
                                <div class="gmb-pv-date" style="color:${cfg.cor_texto_data};">${formatar_tempo_relativo_preview(item_rev.criado_em)}</div>
                            </div>
                        </div>
                        <div class="gmb-pv-stars">${estrelas_card}</div>
                        <div class="gmb-pv-comment" style="color:${cfg.cor_texto_comentario};">${texto_comentario_html}</div>
                        ${tem_leia_mais ? `<span class="gmb-pv-readmore" style="color:${cfg.cor_link};">Leia mais</span>` : ''}
                        ${html_midias}
                    </div>
                `;
            });

            const max_dots = Math.min(total_paginas, 6);
            let html_dots = '';
            for (let d = 0; d < max_dots; d += 1) {
                const dot_ativo = (pagina_preview % max_dots) === d ? 'active' : '';
                html_dots += `<span class="gmb-pv-dot ${dot_ativo}" data-page="${d}"></span>`;
            }

            container_pv.html(`
                ${html_header}
                ${html_filtros}
                <div class="gmb-pv-carousel-wrap">
                    <button type="button" class="gmb-pv-nav gmb-pv-prev" title="Anterior">‹</button>
                    <div class="gmb-pv-grid">${html_cards}</div>
                    <button type="button" class="gmb-pv-nav gmb-pv-next" title="Próximo">›</button>
                </div>
                <div class="gmb-pv-dots">${html_dots}</div>
            `);
        }

        async function carregar_dados_preview_gmb(){
            const cfg = ler_configuracoes_preview();
            const status_el = $('#gmb-preview-status');
            status_el.text('Consultando avaliações no Worker...');

            try {
                const url_requisicao = new URL(cfg.worker_url);
                url_requisicao.searchParams.set('min_rating', cfg.nota_minima);
                url_requisicao.searchParams.set('only_text', cfg.somente_texto);
                url_requisicao.searchParams.set('only_photos', cfg.somente_fotos);
                url_requisicao.searchParams.set('sort', cfg.ordenacao);
                url_requisicao.searchParams.set('limit', cfg.limite);
                url_requisicao.searchParams.set('exclude', cfg.palavras_excluidas);
                url_requisicao.searchParams.set('nocache', '1');

                const resposta_api = await fetch(url_requisicao.toString());
                const json_dados = await resposta_api.json();

                if (!resposta_api.ok || !json_dados || !Array.isArray(json_dados.avaliacoes)) {
                    throw new Error(json_dados?.error || 'Resposta inválida do Worker.');
                }

                dados_preview_cache = json_dados;
                status_el.text(`Exibindo ${json_dados.total_filtrado} de ${json_dados.total_avaliacoes} avaliações (Nota média: ${Number(json_dados.nota_media || 0).toFixed(1).replace('.', ',')}).`);
                renderizar_preview_gmb();
            } catch (erro_pv) {
                status_el.text('Erro ao carregar preview: ' + erro_pv.message);
            }
        }

        $(document).off('click', '#btn-gmb-refresh-preview').on('click', '#btn-gmb-refresh-preview', function(){
            pagina_preview = 0;
            carregar_dados_preview_gmb();
        });

        $(document).off('click', '#gmb-reviews-live-preview .gmb-pv-prev').on('click', '#gmb-reviews-live-preview .gmb-pv-prev', function(){
            pagina_preview -= 1;
            renderizar_preview_gmb();
        });

        $(document).off('click', '#gmb-reviews-live-preview .gmb-pv-next').on('click', '#gmb-reviews-live-preview .gmb-pv-next', function(){
            pagina_preview += 1;
            renderizar_preview_gmb();
        });

        $(document).off('click', '#gmb-reviews-live-preview .gmb-pv-dot').on('click', '#gmb-reviews-live-preview .gmb-pv-dot', function(){
            pagina_preview = parseInt($(this).data('page'), 10) || 0;
            renderizar_preview_gmb();
        });

        $(document).off('click', '#gmb-reviews-live-preview .gmb-pv-filter-btn').on('click', '#gmb-reviews-live-preview .gmb-pv-filter-btn', function(){
            filtro_midia_preview = String($(this).data('filter') || 'all');
            pagina_preview = 0;
            renderizar_preview_gmb();
        });

        $(document).off('input change', '.gmb-preview-trigger').on('input change', '.gmb-preview-trigger', function(){
            clearTimeout(timer_debounce_preview);
            timer_debounce_preview = setTimeout(function(){
                pagina_preview = 0;
                carregar_dados_preview_gmb();
            }, 300);
        });

        $(document).off('changeColor input change', '.gmb-color-input').on('changeColor input change', '.gmb-color-input', function(){
            renderizar_preview_gmb();
        });

        carregar_dados_preview_gmb();
    }
};
