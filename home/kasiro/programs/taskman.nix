# home/kasiro/programs/taskman.nix
{ pkgs, lib, ... }:
let
  taskman-orig = pkgs.rustPlatform.buildRustPackage rec {
    pname = "taskman";
    version = "0.1.46";

    src = pkgs.fetchFromGitHub {
      owner = "aufkrawall";
      repo = "taskman";
      rev = "v${version}";
      hash = "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="; # Временная заглушка
    };

    cargoHash = "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="; # Временная заглушка

    nativeBuildInputs = with pkgs; [ pkg-config ];
    
    # Поднимаем всё, что нужно winit/egui для работы на Linux
    buildInputs = with pkgs; [
      libx11
      libxkbcommon
      wayland
      fontconfig
      freetype
      libglvnd
    ];

    # Собираем только основной пакет приложения, игнорируя Windows-инсталлер и сервис
    cargoBuildFlags = [ "-p" "tm-app" ];

    meta = with lib; {
      description = "Native-feeling Task Manager reimplementation in Rust";
      homepage = "https://github.com/aufkrawall/taskman";
      license = licenses.mit;
      platforms = platforms.linux;
      mainProgram = "taskman";
    };
  };
in
{
  home.packages = [ taskman-orig ];
}
