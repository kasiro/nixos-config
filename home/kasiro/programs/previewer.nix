{ pkgs, ... }:
let
  appimage_version = "0.2.8";
  appimage = pkgs.fetchurl {
    url = "https://github.com/kuiperbelt-dev/cosmic-ext-previewer/releases/download/v${appimage_version}/cosmic-ext-previewer-${appimage_version}-x86_64.AppImage";
    hash = "sha256-ZdIZ/ar1QtX4H932ziO9lkpYSnUVO9qk5CRSRho8yYg=";
  };
  previewer = pkgs.writeShellScriptBin "previewer" ''
    exec ${pkgs.appimage-run}/bin/appimage-run ${appimage} "$@"
  '';
  mime = [ "image/png" "image/jpeg" "image/webp" "image/gif"
           "image/avif" "image/heif" "image/svg+xml" "application/pdf" ];
in {
  home.packages = [ previewer ];

  xdg.desktopEntries.previewer = {
    name = "Previewer";
    exec = "${previewer}/bin/previewer %F";
    icon = "image-x-generic";
    terminal = false;
    categories = [ "Graphics" "Viewer" ];
    mimeType = mime;
  };

  xdg.mimeApps = {
    enable = true;
    defaultApplications = builtins.listToAttrs
      (map (m: { name = m; value = "previewer.desktop"; }) mime);
  };

  # запасной вход: правый клик → Scripts → Quick Look
  xdg.dataFile."luciole/scripts/Quick Look" = {
    executable = true;
    text = ''
      #!/bin/sh
      exec ${previewer}/bin/previewer "$@"
    '';
  };
}
