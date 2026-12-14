# Запуск динамически слинкованных бинарников извне nixpkgs
{ pkgs, ... }:
{
  programs.nix-ld.enable = true;

  # gtk2 помечен в nixpkgs как broken (удаление в 27.05), но он нужен nix-ld
  # для внешних бинарников. Понижаем проблему до предупреждения, чтобы eval не падал.
  # nixpkgs.config.problems.handlers."gtk+".broken = "warn";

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
  ];
}
