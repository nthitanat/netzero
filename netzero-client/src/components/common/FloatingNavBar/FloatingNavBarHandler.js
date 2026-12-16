const FloatingNavBarHandler = (stateFloatingNavBar, setFloatingNavBar, onNavigate, navigate, logout) => {
  return {
    handleNavClick: (path, label) => {
      console.log("NavBar clicked:", path, label); // Debug log
      setFloatingNavBar("activeRoute", path);
      
      if (onNavigate) {
        console.log("Calling onNavigate:", onNavigate); // Debug log
        onNavigate(path, label);
      } else if (navigate) {
        console.log("Using navigate function"); // Debug log
        navigate(path);
      } else {
        console.log("No navigation function available"); // Debug log
      }
    },

    // Navigation with auto-collapse on mobile
    handleNavClickWithCollapse: (path, label) => {
      console.log("NavBar clicked:", path, label); // Debug log
      setFloatingNavBar("activeRoute", path);
      
      if (onNavigate) {
        console.log("Calling onNavigate:", onNavigate); // Debug log
        onNavigate(path, label);
      } else if (navigate) {
        console.log("Using navigate function"); // Debug log
        navigate(path);
      } else {
        console.log("No navigation function available"); // Debug log
      }

      // Auto-collapse on mobile after navigation
      if (window.innerWidth <= 768) {
        setTimeout(() => {
          setFloatingNavBar('isCollapsed', true);
        }, 300);
      }
    },

    // Toggle navbar visibility (for mobile)
    handleToggleNavbar: () => {
      setFloatingNavBar('isCollapsed', !stateFloatingNavBar.isCollapsed);
    },

    handleMouseEnter: (index) => {
      setFloatingNavBar("hoveredIndex", index);
    },

    handleMouseLeave: () => {
      setFloatingNavBar("hoveredIndex", null);
    },

    handleScroll: () => {
      const currentScrollY = window.scrollY;
      const isScrollingDown = currentScrollY > stateFloatingNavBar.lastScrollY;
      
      // Hide/show navbar based on scroll direction
      if (isScrollingDown && currentScrollY > 100) {
        setFloatingNavBar("isVisible", false);
      } else {
        setFloatingNavBar("isVisible", true);
      }
      
      setFloatingNavBar("lastScrollY", currentScrollY);
    },

    setActiveRoute: (route) => {
      setFloatingNavBar("activeRoute", route);
    },

    // Authentication-related handlers
    handleLoginClick: () => {
      setFloatingNavBar("showLoginModal", true);
    },

    handleLoginSuccess: (userData) => {
      setFloatingNavBar("showLoginModal", false);
      console.log('User logged in:', userData);
    },

    handleUserClick: () => {
      setFloatingNavBar("showUserMenu", !stateFloatingNavBar.showUserMenu);
    },

    handleProfileClick: () => {
      setFloatingNavBar("showUserMenu", false);
      if (navigate) {
        navigate('/profile');
      }
    },

    handleMyOrdersClick: () => {
      setFloatingNavBar("showUserMenu", false);
      if (navigate) {
        navigate('/my-orders');
      }
    },

    handleSellerDashboardClick: () => {
      setFloatingNavBar("showUserMenu", false);
      if (navigate) {
        navigate('/seller-dashboard');
      }
    },

    handleEventDashboardClick: () => {
      setFloatingNavBar("showUserMenu", false);
      if (navigate) {
        navigate('/event-dashboard');
      }
    },

    handleCommunityManagementClick: () => {
      setFloatingNavBar("showUserMenu", false);
      if (navigate) {
        navigate('/community-management');
      }
    },

    handleLogoutClick: async () => {
      setFloatingNavBar("showUserMenu", false);
      try {
        if (logout) {
          await logout();
        }
      } catch {
        console.error('Logout could not be completed');
      }
    },

    handleUserMenuBlur: (e) => {
      // Close menu when clicking outside
      if (!e.currentTarget.contains(e.relatedTarget)) {
        setFloatingNavBar("showUserMenu", false);
      }
    },

    handleCloseLoginModal: () => {
      setFloatingNavBar("showLoginModal", false);
    }
  };
};

export default FloatingNavBarHandler;
