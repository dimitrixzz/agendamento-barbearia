CREATE TABLE barbeiros (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nome VARCHAR(80) NOT NULL,
    email VARCHAR(120) NOT NULL UNIQUE,
    senha_hash VARCHAR(255) NOT NULL
);

CREATE TABLE servicos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nome VARCHAR(80) NOT NULL,
    duracao_min SMALLINT UNSIGNED NOT NULL,
    preco DECIMAL(8,2) NOT NULL,
    ativo TINYINT(1) NOT NULL DEFAULT 1
);

CREATE TABLE jornadas (
    barbeiro_id INT NOT NULL,
    dia_semana TINYINT UNSIGNED NOT NULL, -- 0 = domingo
    inicio TIME NOT NULL,
    fim TIME NOT NULL,
    PRIMARY KEY (barbeiro_id, dia_semana),
    FOREIGN KEY (barbeiro_id) REFERENCES barbeiros(id)
);

CREATE TABLE bloqueios (
    id INT AUTO_INCREMENT PRIMARY KEY,
    barbeiro_id INT NOT NULL,
    inicio DATETIME NOT NULL,
    fim DATETIME NOT NULL,
    FOREIGN KEY (barbeiro_id) REFERENCES barbeiros(id)
);

CREATE TABLE clientes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nome VARCHAR(80) NOT NULL,
    whatsapp VARCHAR(13) NOT NULL UNIQUE
);

CREATE TABLE agendamentos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    cliente_id INT NOT NULL,
    nome VARCHAR(80) NOT NULL DEFAULT '',
    barbeiro_id INT NOT NULL,
    servico_id INT NOT NULL,
    inicio DATETIME NOT NULL,
    fim DATETIME NOT NULL,
    preco DECIMAL(8,2) NOT NULL,
    codigo CHAR(32) NOT NULL UNIQUE,
    situacao ENUM('marcado', 'atendido', 'cancelado') NOT NULL DEFAULT 'marcado',
    FOREIGN KEY (cliente_id) REFERENCES clientes(id),
    FOREIGN KEY (barbeiro_id) REFERENCES barbeiros(id),
    FOREIGN KEY (servico_id) REFERENCES servicos(id),
    INDEX (barbeiro_id, inicio)
);

CREATE TABLE fila_espera (
    id INT AUTO_INCREMENT PRIMARY KEY,
    cliente_id INT NOT NULL,
    nome VARCHAR(80) NOT NULL DEFAULT '',
    barbeiro_id INT NOT NULL,
    servico_id INT NOT NULL,
    dia DATE NOT NULL,
    criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (cliente_id, barbeiro_id, dia),
    FOREIGN KEY (cliente_id) REFERENCES clientes(id),
    FOREIGN KEY (barbeiro_id) REFERENCES barbeiros(id),
    FOREIGN KEY (servico_id) REFERENCES servicos(id)
);

-- Anota tentativas (login e pedidos públicos) para frear quem abusa.
CREATE TABLE tentativas (
    chave VARCHAR(190) NOT NULL,
    quando DATETIME NOT NULL,
    INDEX (chave, quando)
);

-- Sessões do barbeiro. Guarda só o resumo (SHA-256) do cookie, nunca o cookie.
CREATE TABLE sessoes (
    resumo CHAR(64) PRIMARY KEY,
    barbeiro_id INT NOT NULL,
    expira DATETIME NOT NULL
);
