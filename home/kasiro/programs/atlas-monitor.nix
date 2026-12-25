# atlas-monitor.nix
{ config, lib, pkgs, ... }:

let
  am = pkgs.buildGoModule rec {
    pname = "atlas-monitor";
    version = "0.14.0";

    src = pkgs.fetchFromGitHub {
      owner = "EternalCoder454";
      repo = "atlas-monitor";
      rev = "v${version}";
      hash = "sha256-fhvnUZC7Xo7Ry01GvTaoWG2Qu3Whvh6qgc77Fetjf5I="; # Nix подставит реальный хеш при первой сборке
    };

    vendorHash = "sha256-RvfI7JDUxQmI7k2nLCsmpHgV1Ed+M2cgwj/aoKM3w+E="; # Аналогично

    # Используем последнюю версию Go из nixpkgs
    go = pkgs.go_latest;

    # gotk4 требует CGO
    env.CGO_ENABLED = 1;

    nativeBuildInputs = with pkgs; [
      pkg-config
      wrapGAppsHook4
      gobject-introspection
    ];

    buildInputs = with pkgs; [
      gtk4
      libadwaita
      glib
    ];

    installPhase = ''
      runHook preInstall
      make install PREFIX=$out
      runHook postInstall
    '';

    meta = with lib; {
      description = "Lightweight GTK4 system monitor";
      homepage = "https://github.com/EternalCoder454/atlas-monitor";
      license = licenses.mit; # проверьте лицензию в репозитории
      mainProgram = "atlas-monitor";
      platforms = platforms.linux;
    };
  };
in
{
  home.packages = [ am ];
}
