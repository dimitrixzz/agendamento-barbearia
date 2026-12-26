/* Efeitos da barbearia: chave de claro e escuro, página atual no menu e a abertura.
 * Carrega no <head> para a tela já abrir na cor certa. Sem este arquivo o site funciona igual. */
(function () {
"use strict";
var CHAVE = "barbearia-tema", raiz = document.documentElement, botao;
var sistema = window.matchMedia("(prefers-color-scheme: dark)");
var parado = window.matchMedia("(prefers-reduced-motion: reduce)");

function escolhido() { try { return localStorage.getItem(CHAVE); } catch (e) { return null; } }
function aplicar(tema) {
    tema = tema || escolhido() || (sistema.matches ? "escuro" : "claro");
    raiz.setAttribute("data-tema", tema);
    if (botao) botao.setAttribute("aria-checked", String(tema === "escuro"));
}

/* Uma chave: sol de um lado, lua do outro. A escolha fica guardada; sem escolha, segue o aparelho. */
function criarChave() {
    var barra = document.createElement("div");
    barra.className = "barra-tema";
    botao = document.createElement("button");
    botao.type = "button";
    botao.className = "tema";
    botao.setAttribute("role", "switch");
    botao.setAttribute("aria-label", "Modo escuro");
    botao.innerHTML = '<span class="trilho" aria-hidden="true"><span class="bolinha"></span>' +
        '<svg class="sol" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/></svg>' +
        '<svg class="lua" viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg></span>';
    botao.addEventListener("click", function () {
        var novo = raiz.getAttribute("data-tema") === "escuro" ? "claro" : "escuro";
        try { localStorage.setItem(CHAVE, novo); } catch (e) {}
        if (document.startViewTransition && !parado.matches) document.startViewTransition(function () { aplicar(novo); });
        else aplicar(novo);
    });
    barra.appendChild(botao);
    document.body.insertBefore(barra, document.body.firstChild);
    aplicar(raiz.getAttribute("data-tema"));
}

function marcarMenu() {
    var aqui = location.pathname.split("/").pop();
    var link = document.querySelector('nav a[href="' + encodeURIComponent(aqui) + '"]');
    if (link) link.setAttribute("aria-current", "page");
}

/* Abertura: só na primeira entrada pela página de agendamento. Toque ou tecla pula. */
function abrir() {
    if (parado.matches || location.search || location.pathname !== "/") return;
    try {
        if (sessionStorage.getItem("barbearia-abertura")) return;
        sessionStorage.setItem("barbearia-abertura", "1");
    } catch (e) { return; }
    var tela = document.createElement("div");
    tela.className = "abertura";
    tela.setAttribute("aria-hidden", "true");
    tela.innerHTML = '<div class="poste"><i></i></div><div class="letras">' +
        "BARBEARIA".split("").map(function (letra, i) { return '<b style="--i:' + i + '">' + letra + "</b>"; }).join("") +
        '</div><p>Marque seu horário</p><div class="carga"><i></i></div>';
    var saiu = false;
    function sair() {
        if (saiu) return;
        saiu = true;
        tela.classList.add("saindo");
        document.removeEventListener("keydown", sair);
        setTimeout(function () { tela.remove(); }, 350);
    }
    tela.addEventListener("click", sair);
    document.addEventListener("keydown", sair);
    setTimeout(sair, 1800);
    document.body.appendChild(tela);
}

aplicar();
if (sistema.addEventListener) sistema.addEventListener("change", function () { aplicar(); });
window.addEventListener("storage", function (e) { if (e.key === CHAVE) aplicar(); });
document.addEventListener("DOMContentLoaded", function () { criarChave(); marcarMenu(); abrir(); });
})();
