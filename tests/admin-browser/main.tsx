import React from "react";
import {createRoot} from "react-dom/client";
import {BrowserRouter} from "react-router-dom";
import {Toaster} from "sonner";
import {DashboardInner} from "../../src/pages/Index";
import SettingsPage from "../../src/pages/settings/page";
import "../../src/index.css";
createRoot(document.getElementById("root")!).render(<BrowserRouter>{window.location.pathname==="/dashboard" ? <DashboardInner/> : <SettingsPage/>}<Toaster/></BrowserRouter>);
