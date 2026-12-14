# Точка входа — только оглавление. Вся логика в модулях.
{ inputs, ... }: {
  imports = [
    ./modules
    ./users
  ];
  disabledModules = [ "${inputs.nixarchy}/modules/nixos.nix" ];

  system.stateVersion = "26.05";
}
