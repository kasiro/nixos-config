# Запуск динамически слинкованных бинарников извне nixpkgs
{ pkgs, ... }:
{
  programs.nix-ld.enable = true;

  # библиотеки для обычных не nix программ если будут нужны или будут ошибки.
  programs.nix-ld.libraries = with pkgs; [
    libx11
    libxext
    libxrandr
    libxi
    libxcursor
    libxinerama
    libGL
    fontconfig
    freetype
    qt6.qtbase
    wayland
    stdenv.cc.cc.lib
    zlib
    openssl
  ];
}
