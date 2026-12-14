# home/kasiro/desktop/niri.nix
{ pkgs, lib, ... }:
{
  # Сам конфиг Niri
  xdg.configFile."niri/config.kdl".source = ./config.kdl;

  # Базовые программы, которые Niri ожидает увидеть (терминал и лаунчер).
  # Это важно, чтобы вы могли хоть что-то запустить при первом входе.
  home.packages = with pkgs; [
    kitty     # или alacritty, который Niri использует по умолчанию
  ];

  programs.noctalia = {
    enable = true;
    package = pkgs.noctalia;
    settings = ../hyprland/settings.toml;
  };
}
