{ lib, rustPlatform, fetchFromGitHub, pkg-config, openssl, ... }:

rustPlatform.buildRustPackage rec {
  pname = "niri-pip";
  version = "0.3.2"; # Проверьте актуальную версию на GitHub

  src = fetchFromGitHub {
    owner = "t1ktakdev";
    repo = "niri-pip";
    rev = "v${version}"; # или конкретный коммит
    hash = "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="; # Замените на реальный хэш
  };

  cargoHash = "sha256-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB="; # Замените на реальный хэш

  nativeBuildInputs = [ pkg-config ];
  buildInputs = [ openssl ];

  # niri-pip может ожидать, что некоторые файлы будут доступны в определённых местах
  # Возможно, потребуется добавить postInstall или postPatch для корректировки путей
}
