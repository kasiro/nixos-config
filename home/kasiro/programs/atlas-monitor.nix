# home/kasiro/programs/atlas-monitor.nix
{ lib, pkgs, ... }:
let
  am-unwrapped = pkgs.buildGoModule rec {
    pname = "atlas-monitor";
    version = "0.14.0";
    src = pkgs.fetchFromGitHub {
      owner = "EternalCoder454";
      repo = "atlas-monitor";
      rev = "v${version}";
      hash = "sha256-fhvnUZC7Xo7Ry01GvTaoWG2Qu3Whvh6qgc77Fetjf5I=";
    };
    vendorHash = "sha256-RvfI7JDUxQmI7k2nLCsmpHgV1Ed+M2cgwj/aoKM3w+E=";
    subPackages = [ "." ];
    doCheck = false;
    env.CGO_ENABLED = 1;
    nativeBuildInputs = with pkgs; [ pkg-config wrapGAppsHook4 gobject-introspection ];
    buildInputs = with pkgs; [ gtk4 libadwaita glib ];
    installPhase = ''
      runHook preInstall
      make install PREFIX=$out
      runHook postInstall
    '';
    meta = with lib; {
      description = "Lightweight GTK4 system monitor";
      homepage = "https://github.com/EternalCoder454/atlas-monitor";
      license = licenses.mit;
      mainProgram = "atlas-monitor";
      platforms = platforms.linux;
    };
  };
in
{
  home.packages = [
    # Оборачиваем бинарник, чтобы он увидел libnvidia-ml.so в рантайме.
    # Берём пакет напрямую из pkgs, а не из config.hardware.
    (pkgs.writeShellScriptBin "atlas-monitor" ''
      export LD_LIBRARY_PATH="${pkgs.linuxPackages.nvidia_x11}/lib:$LD_LIBRARY_PATH"
      exec ${am-unwrapped}/bin/atlas-monitor "$@"
    '')
  ];
}
