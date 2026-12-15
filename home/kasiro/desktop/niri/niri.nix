# home/kasiro/desktop/niri.nix
{ pkgs, lib, ... }:
{
  # Сам конфиг Niri
  xdg.configFile."niri/config.kdl".source = ./config.kdl;

  # Базовые программы, которые Niri ожидает увидеть (терминал и лаунчер).
  # Это важно, чтобы вы могли хоть что-то запустить при первом входе.
  # xwayland-satellite — XWayland-сервер, который niri запускает сам, если находит в PATH.
  home.packages = with pkgs; [
    kitty               # терминал (Mod+Return)
    xwayland-satellite  # XWayland для X11-приложений
  ];

  # Noctalia (бар, обои) уже включена в ../hyprland.nix для этого же
  # пользователя; повторное объявление programs.noctalia.package здесь
  # даёт ошибку «defined multiple times». Сам niri запускает её
  # через spawn-at-startup в config.kdl.
}
