// Independent userspace helper for an already present EVDI card. Never loads a module.
#include "evdi_lib.h"
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
static evdi_handle handle;
static volatile sig_atomic_t stopping;
static struct evdi_buffer frame;
static int registered, pending;
static void stop(int sig) { (void)sig; stopping = 1; }
static void grab(void) { struct evdi_rect rects[16]; int count=16; evdi_grab_pixels(handle,rects,&count); pending=0; }
static void ready(int id,void *data) { (void)id;(void)data;if(registered)grab(); }
static void mode_changed(struct evdi_mode mode,void *data) {
 (void)data;
 if(registered){evdi_unregister_buffer(handle,1);free(frame.buffer);registered=0;}
 pending=0;
 if(mode.width<1||mode.height<1||mode.width>3840||mode.height>2160||mode.bits_per_pixel!=32){stopping=1;return;}
 memset(&frame,0,sizeof(frame));frame.id=1;frame.width=mode.width;frame.height=mode.height;frame.stride=mode.width*4;
 frame.buffer=calloc((size_t)mode.height,(size_t)frame.stride);if(!frame.buffer){stopping=1;return;}
 evdi_register_buffer(handle,frame);registered=1;
}
static void edid(unsigned char *e) {
 const unsigned char header[]={0,255,255,255,255,255,255,0};memset(e,0,128);memcpy(e,header,8);
 e[8]=0x40;e[9]=0x58;e[10]=1;e[16]=1;e[17]=36;e[18]=1;e[19]=4;e[20]=0xA5;e[21]=16;e[22]=9;e[23]=120;e[24]=0x0A;
 const unsigned char colour[]={0xEE,0x91,0xA3,0x54,0x4C,0x99,0x26,0x0F,0x50,0x54};memcpy(e+25,colour,10);
 e[35]=0x20;for(int i=38;i<54;i++)e[i]=1;
 const unsigned char timing[]={0x01,0x1D,0,0x72,0x51,0xD0,0x1E,0x20,0x6E,0x28,0x55,0,0xA0,0x5A,0,0,0,0x1E};memcpy(e+54,timing,18);
 e[75]=0xFC;memcpy(e+77,"PhoneBox\n     ",13);
 e[93]=0xFF;memcpy(e+95,"Custom\n      ",13);
 e[111]=0xFD;e[113]=50;e[114]=75;e[115]=20;e[116]=80;e[117]=16;e[119]=10;
 unsigned int sum=0;for(int i=0;i<127;i++)sum+=e[i];e[127]=(unsigned char)(-sum);
}
int main(int argc,char **argv) {
 unsigned char data[128];edid(data);
 if(argc==2&&!strcmp(argv[1],"--edid")){return fwrite(data,1,sizeof(data),stdout)==sizeof(data)?0:1;}
 if(argc!=2||(strcmp(argv[1],"--check")&&strcmp(argv[1],"--run"))){fputs("Usage: phonebox-monitor --check | --run | --edid\n",stderr);return 2;}
 int device=-1;for(int i=0;i<16;i++)if(evdi_check_device(i)==AVAILABLE){device=i;break;}
 if(device<0){fputs("No existing EVDI card. Nothing was changed.\n",stderr);return 3;}
 if(!strcmp(argv[1],"--check")){printf("Existing EVDI card: %d\n",device);return 0;}
 handle=evdi_open(device);if(!handle){fputs("Cannot open EVDI card\n",stderr);return 4;}
 signal(SIGINT,stop);signal(SIGTERM,stop);
 struct evdi_event_context events={0};events.mode_changed_handler=mode_changed;events.update_ready_handler=ready;
 evdi_connect2(handle,data,sizeof(data),3840*2160,3840*2160*60);
 struct pollfd fd={evdi_get_event_ready(handle),POLLIN,0};
 while(!stopping){if(poll(&fd,1,66)>0)evdi_handle_events(handle,&events);if(registered&&!pending){pending=1;if(evdi_request_update(handle,1))grab();}}
 evdi_disconnect(handle);if(registered){evdi_unregister_buffer(handle,1);free(frame.buffer);}evdi_close(handle);return 0;
}
