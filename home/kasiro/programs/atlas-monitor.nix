# atlas-monitor.nix
{ lib
, buildGoModule
, fetchFromGitHub
, pkg-config
, gtk4
, libadwaita
, glib
, wrapGAppsHook4
, gobject-introspection
, go_latest
}:
let
am = buildGoModule rec {
  pname = "atlas-monitor";
  version = "0.14.0"; # TODO: взять последний тег из https://github.com/EternalCoder454/atlas-monitor/releases

  src = fetchFromGitHub {
    owner = "EternalCoder454";
    repo = "atlas-monitor";
    rev = "v${version}";
    hash = lib.fakeHash; # nix подставит настоящий хеш при первой сборке
  };

  vendorHash = lib.fakeHash; # аналогично

  # Go 1.24+ (если в nixpkgs такого ещё нет — см. раздел "Если что-то не так")
  go = go_latest;

  # gotk4 требует CGO
  env.CGO_ENABLED = 1;

  nativeBuildInputs = [
    pkg-config
    wrapGAppsHook4
    gobject-introspection
  ];

  buildInputs = [
    gtk4
    libadwaita
    glib
  ];

  # Если в репо есть Makefile — используем его вместо стандартной сборки
  buildPhase = ''
    runHook preBuild
    make
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall
    install -Dm755 atlas-monitor $out/bin/atlas-monitor
    runHook postInstall
  '';

  meta = with lib; {
    description = "Lightweight GTK4 system monitor";
    homepage = "https://github.com/EternalCoder454/atlas-monitor";
    license = licenses.mit; # проверь в репо
    mainProgram = "atlas-monitor";
    platforms = platforms.linux;
  };
};
in {
  home.packages = [ am ];
}
