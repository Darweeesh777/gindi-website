"""
URL configuration for config project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/5.2/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
from django.conf import settings
from django.contrib import admin
from django.urls import include, path, re_path
from django.views.static import serve

from apps.core import views as core_views

urlpatterns = [
    path('robots.txt', core_views.robots_txt, name='robots_txt'),
    path('favicon.ico', core_views.favicon),
    path('admin/', admin.site.urls),
    path('', include('apps.core.urls')),
]

# The Gindi Studio app on the development server; on the live site it is a
# static folder, published by export_static.
if settings.DEBUG:
    urlpatterns += [
        path('app/', serve, {'path': 'index.html', 'document_root': settings.BASE_DIR / 'studio_app'}),
        re_path(r'^app/(?P<path>.+)$', serve, {'document_root': settings.BASE_DIR / 'studio_app'}),
    ]

handler404 = 'apps.core.views.page_not_found'
handler500 = 'apps.core.views.server_error'
