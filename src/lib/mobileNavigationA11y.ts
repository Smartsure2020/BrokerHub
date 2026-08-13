export interface MobileNavigationA11yState {
  'aria-hidden'?: 'true';
  inert?: true;
  role?: 'dialog';
  'aria-modal'?: 'true';
  'aria-label'?: 'Workspace navigation';
}

export function getMobileNavigationA11yState(isMobileViewport: boolean, isOpen: boolean): MobileNavigationA11yState {
  const closedMobileNavigation = isMobileViewport && !isOpen;
  return {
    ...(closedMobileNavigation ? { 'aria-hidden': 'true' as const, inert: true as const } : {}),
    ...(isOpen ? { role: 'dialog' as const, 'aria-modal': 'true' as const, 'aria-label': 'Workspace navigation' as const } : {}),
  };
}
