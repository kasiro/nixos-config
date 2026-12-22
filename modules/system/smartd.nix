# S.M.A.R.T. мониторинг диска (HDD /dev/sda)
{ ... }:
{
  services.smartd = {
    enable = true;
    devices = [
      { device = "/dev/sda"; }
    ];
  };
}
