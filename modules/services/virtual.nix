# Podman вместо Docker: без демона, rootless, docker-совместимый CLI и сокет
{ pkgs, ... }:
{
  # Включаем демон libvirt и менеджер виртуальных машин
  virtualisation.libvirtd.enable = true;
  programs.virt-manager.enable = true;
  
  # Добавляем вашего пользователя в группу для управления виртуалками
  users.users.kasiro.extraGroups = [ "libvirtd" ];
}

